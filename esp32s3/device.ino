#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <SPI.h>
#include <MFRC522.h>
#include <Wire.h>
#include <ArduinoJson.h>
#include <WiFiManager.h>
#include <Preferences.h>
#include <esp_wifi.h>

// ================= OLED LIBRARY (SH1106) =================
#include <Adafruit_GFX.h>
#include <Adafruit_SH110X.h>
#define OLED_WIDTH 128
#define OLED_HEIGHT 64
Adafruit_SH1106G display(OLED_WIDTH, OLED_HEIGHT, &Wire, -1);

// ================= SUPABASE CONFIGURATION =================
const char* SUPABASE_URL = "https://loicsbdylrumreqhiekj.supabase.co/functions/v1/smart-function";
const char* DEVICE_SECRET = "test-device-secret-CHANGE-ME"; 
const char* WIFI_AP_NAME = "SmartRFID-Setup";

// ================= HARDWARE PINS =================
#define SS_PIN    10
#define RST_PIN   14
#define SCK_PIN   12
#define MOSI_PIN  11
#define MISO_PIN  13
#define OLED_SDA  8
#define OLED_SCL  9
#define BUZZER_PIN 7

// ================= OBJECTS & STATE =================
MFRC522 mfrc522(SS_PIN, RST_PIN);
Preferences prefs;
WiFiManager wm;

String lastUid = "";
unsigned long lastScanTime = 0;
bool internetOK = false;
bool supabaseOK = false;

// --- RC522 WATCHDOG VARIABLES ---
unsigned long lastRfidCheck = 0;

// --- REAL-TIME NETWORK CHECK ---
unsigned long lastNetworkCheck = 0;

// --- NON-BLOCKING BUZZER & SCREEN ---
int beepTicks = 0;
unsigned long lastBeepTime = 0;
bool buzzerState = false;
bool isShowingResult = false;
unsigned long resultShownTime = 0;

// Forward declarations
void showWifiError(int status);
void updateBuzzer();
void startBeep(int count);
void checkRfidHealth();
void reinitRC522Hardware();

void setup() {
  Serial.begin(115200);
  delay(1000);
  
  pinMode(BUZZER_PIN, OUTPUT);
  digitalWrite(BUZZER_PIN, LOW);
  pinMode(RST_PIN, OUTPUT);
  digitalWrite(RST_PIN, HIGH);

  // Init OLED
  Wire.begin(OLED_SDA, OLED_SCL);
  Wire.setClock(400000);
  if(!display.begin(0x3C, true)) {
    Serial.println("SH1106 allocation failed");
  }
  display.clearDisplay();
  drawCenteredText("SMART RFID", 20, 2);
  drawCenteredText("Booting...", 45, 1);
  display.display();

  // Init RC522
  SPI.begin(SCK_PIN, MISO_PIN, MOSI_PIN, SS_PIN);
  mfrc522.PCD_Init();
  delay(100);

  // --- WIFI MANAGER ---
  wm.setDebugOutput(false); 
  wm.setConfigPortalTimeout(300); 
  wm.setConnectTimeout(60);       
  wm.setCustomHeadElement("<style>.msg{border-left:5px solid #f0ad4e;background-color:#fcf8e3;padding:10px;margin-bottom:15px;font-family:sans-serif;font-size:14px;color:#8a6d3b;} .msg b{color:#c9302c;}</style>");
  wm.setCustomMenuHTML("<div class='msg'>⚠️ <b>IMPORTANT:</b> The ESP32 only supports <b>2.4GHz</b> Wi-Fi networks.</div>");

  display.clearDisplay();
  drawCenteredText("WI-FI SETUP", 25, 1);
  drawCenteredText("Connect to:", 38, 1);
  drawCenteredText(WIFI_AP_NAME, 50, 1);
  display.display();

  WiFi.setSleep(false); 

  if (!wm.autoConnect(WIFI_AP_NAME)) {
    ESP.restart(); 
  }
  
  esp_wifi_set_ps(WIFI_PS_NONE);
  
  wl_status_t wifiStatus = WiFi.status();
  if (wifiStatus != WL_CONNECTED) {
    showWifiError(wifiStatus);
    delay(5000);
    ESP.restart();
  }

  display.clearDisplay();
  drawCenteredText("WIFI CONNECTED", 25, 1);
  drawCenteredText(WiFi.SSID(), 38, 1); 
  drawCenteredText("Checking Net...", 52, 1);
  display.display();
  
  internetOK = checkInternet();
  supabaseOK = checkSupabase();
  showReadyScreen();
  
  startBeep(1); 
}

void loop() {
  updateBuzzer(); 
  checkRfidHealth(); 
  handleSerialConfig();

  // REAL-TIME NETWORK MONITORING (Every 2 seconds)
  if (millis() - lastNetworkCheck > 2000) {
    lastNetworkCheck = millis();
    
    if (WiFi.status() == WL_CONNECTED) {
      internetOK = checkInternet();
      supabaseOK = internetOK ? checkSupabase() : false;
      
      // Update screen live if we are just idling
      if (!isShowingResult) {
        showReadyScreen();
      }
    } else {
      internetOK = false;
      supabaseOK = false;
      if (!isShowingResult) showReadyScreen();
    }
  }

  if (isShowingResult && (millis() - resultShownTime > 2500)) {
    isShowingResult = false;
    showReadyScreen();
  }

  // Check for RFID card
  if (mfrc522.PICC_IsNewCardPresent() && mfrc522.PICC_ReadCardSerial()) {
    String uid = getUidString();
    
    if (uid != lastUid || (millis() - lastScanTime > 3000)) {
      lastUid = uid;
      lastScanTime = millis();
      
      mfrc522.PICC_HaltA();
      mfrc522.PCD_StopCrypto1();
      
      startBeep(1); 
      display.clearDisplay();
      
      // Show the REAL current Wi-Fi state, but Net/DB depends on our last check
      drawHeader(WiFi.status() == WL_CONNECTED, internetOK, supabaseOK);
      
      drawCenteredText("CARD DETECTED", 25, 1);
      drawCenteredText(uid, 45, 2);
      display.display();

      processCard(uid);
    }
  }
  
  delay(10); 
}

// ================= AGGRESSIVE RC522 WATCHDOG (NO REBOOTING) =================
void checkRfidHealth() {
  if (millis() - lastRfidCheck > 2000) { 
    lastRfidCheck = millis();
    byte version = mfrc522.PCD_ReadRegister(MFRC522::VersionReg);
    
    if (version == 0x00 || version == 0xFF) {
      reinitRC522Hardware();
    }
  }
}

void reinitRC522Hardware() {
  SPI.end();
  delay(50);
  digitalWrite(RST_PIN, LOW);
  delay(50);
  digitalWrite(RST_PIN, HIGH);
  delay(50);
  SPI.begin(SCK_PIN, MISO_PIN, MOSI_PIN, SS_PIN);
  mfrc522.PCD_Init();
  delay(50);
}

// ================= NON-BLOCKING BUZZER =================
void startBeep(int count) {
  beepTicks = count * 2; 
  lastBeepTime = millis();
}

void updateBuzzer() {
  if (beepTicks > 0) {
    if (millis() - lastBeepTime > 80) { 
      buzzerState = !buzzerState;
      digitalWrite(BUZZER_PIN, buzzerState ? HIGH : LOW);
      lastBeepTime = millis();
      if (!buzzerState) beepTicks--;
    }
  } else {
    digitalWrite(BUZZER_PIN, LOW); 
  }
}

// ================= NETWORK CHECKS =================
bool checkInternet() {
  WiFiClient client;
  client.setTimeout(1000); // Don't wait too long
  if (client.connect("clients3.google.com", 80)) {
    client.print("GET /generate_204 HTTP/1.1\r\nHost: clients3.google.com\r\nConnection: close\r\n\r\n");
    unsigned long timeout = millis();
    while (client.available() == 0) {
      if (millis() - timeout > 1000) { client.stop(); return false; }
    }
    client.stop();
    return true;
  }
  return false;
}

bool checkSupabase() {
  WiFiClientSecure *client = new WiFiClientSecure;
  client->setInsecure();
  client->setTimeout(1500);
  HTTPClient http;
  String healthUrl = String(SUPABASE_URL) + "?health=1";
  http.begin(*client, healthUrl);
  http.setTimeout(1500);
  int httpCode = http.GET();
  http.end();
  delete client;
  return (httpCode == 200);
}

// ================= RFID LOGIC =================
String getUidString() {
  String hexString = "";
  for (byte i = 0; i < mfrc522.uid.size; i++) {
    if (mfrc522.uid.uidByte[i] < 0x10) hexString += "0";
    hexString += String(mfrc522.uid.uidByte[i], HEX);
  }
  hexString.toUpperCase();
  return hexString;
}

void processCard(String uid) {
  if (WiFi.status() != WL_CONNECTED) {
    display.clearDisplay();
    drawHeader(false, false, false);
    drawCenteredText("WIFI OFFLINE", 30, 1);
    display.display();
    startBeep(3); 
    isShowingResult = true;
    resultShownTime = millis();
    return;
  }

  // --- INTERNAL RETRY LOOP (FIXES THE "TAP AGAIN TO WORK" ISSUE) ---
  int httpCode = -1;
  String payload = "";
  
  for (int attempt = 1; attempt <= 2; attempt++) {
    WiFiClientSecure *client = new WiFiClientSecure;
    client->setInsecure();
    HTTPClient http;
    http.begin(*client, SUPABASE_URL);
    http.addHeader("Content-Type", "application/json");
    http.addHeader("x-device-secret", DEVICE_SECRET);
    http.setTimeout(4000); 

    JsonDocument doc;
    doc["uid"] = uid;
    String requestBody;
    serializeJson(doc, requestBody);

    httpCode = http.POST(requestBody);

    if (httpCode > 0) {
      payload = http.getString();
      http.end();
      delete client;
      break; // Success! Break out of the retry loop.
    }
    
    http.end();
    delete client;
    delay(300); // Wait 300ms and try again silently
  }

  // --- CHECK THE RESULT ---
  if (httpCode > 0) {
    internetOK = true;
    supabaseOK = true;
    
    JsonDocument respDoc;
    deserializeJson(respDoc, payload);
    String status = respDoc["status"] | "ERROR";
    
    display.clearDisplay();
    drawHeader(true, true, true); // We know all 3 are working because the POST succeeded!

    if (status == "OK" || status == "CAPTURED") {
      String name = respDoc["person_name"] | "CAPTURED";
      drawCenteredText("ATTENDANCE OK", 20, 1);
      drawCenteredText(name, 38, 1);
      drawCenteredText("Recorded!", 55, 1);
      startBeep(1); 
    } else if (status == "UNREGISTERED") {
      drawCenteredText("UNKNOWN CARD", 25, 1);
      drawCenteredText("Not in system", 40, 1);
      drawCenteredText("Register in Web", 52, 1);
      startBeep(2); 
    } else if (status == "DUPLICATE") {
      String name = respDoc["person_name"] | "ALREADY SCANNED";
      drawCenteredText("DUPLICATE", 20, 1);
      drawCenteredText(name, 38, 1);
      drawCenteredText("Wait a minute", 55, 1);
      startBeep(2); 
    } else {
      drawCenteredText("SERVER ERROR", 30, 1);
      drawCenteredText(status, 45, 1);
      startBeep(3);
    }
  } else {
    // Both attempts failed
    internetOK = false;
    supabaseOK = false;
    display.clearDisplay();
    
    // THE FIX: WiFi is still connected, but Net and DB are offline!
    drawHeader(true, false, false); 
    
    drawCenteredText("SERVER OFFLINE", 30, 1);
    drawCenteredText("Check Internet", 45, 1);
    startBeep(3);
  }
  
  display.display();
  isShowingResult = true;
  resultShownTime = millis();
}

// ================= UI DRAWING HELPERS =================
void showReadyScreen() {
  display.clearDisplay();
  
  // THE FIX: We get the REAL Wi-Fi status directly from the ESP32 hardware
  bool isWifiConnected = (WiFi.status() == WL_CONNECTED);
  
  drawHeader(isWifiConnected, internetOK, supabaseOK);
  drawCenteredText("SYSTEM READY", 25, 1);
  drawCenteredText("TAP YOUR CARD", 45, 1);
  display.display();
}

// NOW TAKES 3 PARAMETERS: WiFi, Internet, Database
void drawHeader(bool wifi, bool net, bool db) {
  display.setTextSize(1);
  display.setTextColor(SH110X_WHITE);
  
  display.setCursor(0, 2);
  display.print(wifi ? "WiFi:OK" : "WiFi:--");
  
  display.setCursor(48, 2);
  display.print(net ? "Net:OK " : "Net:-- ");
  
  display.setCursor(90, 2);
  display.print(db ? "DB:OK" : "DB:--");
  
  display.drawLine(0, 12, 128, 12, SH110X_WHITE);
}

void drawCenteredText(String text, int y, int textSize) {
  int16_t x1, y1;
  uint16_t w, h;
  display.setTextSize(textSize);
  display.setTextColor(SH110X_WHITE);
  display.getTextBounds(text, 0, 0, &x1, &y1, &w, &h);
  int x = (OLED_WIDTH - w) / 2;
  display.setCursor(x, y);
  display.print(text);
}

// ================= WIFI ERROR MAPPING =================
void showWifiError(int status) {
  display.clearDisplay();
  drawCenteredText("WIFI ERROR", 10, 1);
  if (status == WL_NO_SSID_AVAIL) {
    drawCenteredText("NETWORK NOT FOUND", 30, 1);
    drawCenteredText("Is it 2.4GHz?", 45, 1);
  } else if (status == WL_CONNECT_FAILED) {
    drawCenteredText("WRONG PASSWORD", 30, 1);
    drawCenteredText("Try again", 45, 1);
  } else {
    drawCenteredText("CONNECTION FAILED", 30, 1);
  }
  display.display();
}

// ================= SERIAL CONFIG =================
void handleSerialConfig() {
  if (Serial.available()) {
    String cmd = Serial.readStringUntil('\n');
    cmd.trim();
    if (cmd == "SCAN") {
      Serial.println("SCAN_START");
      int n = WiFi.scanNetworks();
      for (int i = 0; i < n; ++i) {
        Serial.println("NET:" + WiFi.SSID(i));
      }
      Serial.println("SCAN_END");
    } 
  }
}