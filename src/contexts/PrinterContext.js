"use client";
import { createContext, useState, useEffect, useCallback, useRef } from "react";
import * as Print from "expo-print";
import { shareAsync } from "expo-sharing";
import * as FileSystem from "expo-file-system";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform, PermissionsAndroid, AppState, Alert } from "react-native";

// Disable Bluetooth for Android 8 and below
const ANDROID_VERSION = Platform.Version;
const BLUETOOTH_ENABLED = Platform.OS !== "android" || ANDROID_VERSION > 26;

// Only import Bluetooth library if enabled
let RNBluetoothClassic = null;
if (BLUETOOTH_ENABLED) {
  try {
    RNBluetoothClassic = require("react-native-bluetooth-classic");
  } catch (error) {
    console.log("Bluetooth library not available:", error);
  }
}

export const PrinterContext = createContext();

export const PrinterProvider = ({ children }) => {
  const [receiptSettings, setReceiptSettings] = useState({
    header: "EcowTech Waste Management",
    footer: "Thank you for choosing EcowTech!",
    showLogo: true,
  });

  // Bluetooth states - only used if Bluetooth is enabled
  const [bluetoothDevices, setBluetoothDevices] = useState([]);
  const [selectedPrinter, setSelectedPrinter] = useState(null);
  const [isBluetoothEnabled, setIsBluetoothEnabled] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [appStateSubscription, setAppStateSubscription] = useState(null);
  const [isCheckingBluetooth, setIsCheckingBluetooth] = useState(false);
  const [bluetoothPermissionsGranted, setBluetoothPermissionsGranted] =
    useState(false);
  const [isInitialized, setIsInitialized] = useState(false);
  const initializingRef = useRef(false);
  const checkingBluetoothRef = useRef(false);
  const permissionsCheckedRef = useRef(false);

  useEffect(() => {
    const loadSettings = async () => {
      try {
        const savedSettings = await AsyncStorage.getItem("receiptSettings");
        if (savedSettings) {
          setReceiptSettings(JSON.parse(savedSettings));
        }
        // Only load Bluetooth settings if enabled
        if (BLUETOOTH_ENABLED) {
          const savedPrinter = await AsyncStorage.getItem("selectedPrinter");
          if (savedPrinter) {
            setSelectedPrinter(JSON.parse(savedPrinter));
          }
        }
      } catch (error) {
        console.error("Error loading settings:", error);
      }
    };

    loadSettings();
    if (BLUETOOTH_ENABLED && !isInitialized && !initializingRef.current) {
      initializeBluetooth();
    } else {
      setIsInitialized(true);
      console.log(`Bluetooth disabled for Android ${ANDROID_VERSION}`);
    }
  }, []);

  const requestBluetoothPermissions = useCallback(async () => {
    if (!BLUETOOTH_ENABLED) return false;
    if (permissionsCheckedRef.current) {
      return bluetoothPermissionsGranted;
    }

    if (Platform.OS !== "android") {
      setBluetoothPermissionsGranted(true);
      permissionsCheckedRef.current = true;
      return true;
    }

    // BLOCK ALL PERMISSION REQUESTS ON ANDROID 8.1
    if (Platform.Version <= 27) {
      console.log(
        "🚫 Android 8.1 detected - Blocking Bluetooth permission requests"
      );
      setBluetoothPermissionsGranted(false);
      permissionsCheckedRef.current = true;
      return false;
    }

    try {
      const permissions = [
        PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
        PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION,
      ];
      if (Platform.Version >= 31) {
        permissions.push(
          PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
          PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
          PermissionsAndroid.PERMISSIONS.BLUETOOTH_ADVERTISE
        );
      } else {
        permissions.push(
          PermissionsAndroid.PERMISSIONS.BLUETOOTH,
          PermissionsAndroid.PERMISSIONS.BLUETOOTH_ADMIN
        );
      }

      const results = await PermissionsAndroid.requestMultiple(permissions);
      const allGranted = Object.values(results).every(
        (result) => result === PermissionsAndroid.RESULTS.GRANTED
      );
      setBluetoothPermissionsGranted(allGranted);
      permissionsCheckedRef.current = true;
      return allGranted;
    } catch (error) {
      console.error("Error requesting Bluetooth permissions:", error);
      setBluetoothPermissionsGranted(false);
      permissionsCheckedRef.current = true;
      return false;
    }
  }, [bluetoothPermissionsGranted]);

  const checkBluetoothState = useCallback(async () => {
    if (!BLUETOOTH_ENABLED || !RNBluetoothClassic) {
      setIsBluetoothEnabled(false);
      return false;
    }
    if (checkingBluetoothRef.current) {
      return isBluetoothEnabled;
    }
    checkingBluetoothRef.current = true;
    setIsCheckingBluetooth(true);
    try {
      const hasPermissions = await requestBluetoothPermissions();
      if (!hasPermissions) {
        setIsBluetoothEnabled(false);
        return false;
      }
      const isEnabled = await RNBluetoothClassic.isBluetoothEnabled();
      setIsBluetoothEnabled(isEnabled);
      return isEnabled;
    } catch (error) {
      console.error("Error checking Bluetooth state:", error);
      setIsBluetoothEnabled(false);
      return false;
    } finally {
      setIsCheckingBluetooth(false);
      checkingBluetoothRef.current = false;
    }
  }, [isBluetoothEnabled, requestBluetoothPermissions]);

  const initializeBluetooth = useCallback(async () => {
    if (!BLUETOOTH_ENABLED || initializingRef.current || isInitialized) {
      return;
    }
    initializingRef.current = true;
    try {
      await checkBluetoothState();
      if (!appStateSubscription) {
        const subscription = AppState.addEventListener(
          "change",
          async (nextAppState) => {
            if (nextAppState === "active") {
              setTimeout(async () => {
                checkingBluetoothRef.current = false;
                await checkBluetoothState();
              }, 1000);
            }
          }
        );
        setAppStateSubscription(subscription);
      }
      setIsInitialized(true);
    } catch (error) {
      console.error("Error initializing Bluetooth:", error);
      setIsBluetoothEnabled(false);
    } finally {
      initializingRef.current = false;
    }
  }, [checkBluetoothState, appStateSubscription, isInitialized]);

  useEffect(() => {
    return () => {
      if (appStateSubscription) {
        try {
          if (typeof appStateSubscription.remove === "function") {
            appStateSubscription.remove();
          }
        } catch (error) {
          console.log("Error removing app state listener:", error);
        }
      }
    };
  }, [appStateSubscription]);

  const scanForPrinters = useCallback(async () => {
    if (!BLUETOOTH_ENABLED || !RNBluetoothClassic) {
      return {
        success: false,
        error: "Bluetooth not available on this device",
      };
    }
    try {
      setIsScanning(true);
      setBluetoothDevices([]);
      const isEnabled = await checkBluetoothState();
      if (!isEnabled) {
        return { success: false, error: "Bluetooth not enabled" };
      }
      const devices = await RNBluetoothClassic.startDiscovery();
      setBluetoothDevices(devices);
      return { success: true, devices: devices };
    } catch (error) {
      console.error("Error scanning for devices:", error);
      return { success: false, error: error.message };
    } finally {
      setIsScanning(false);
    }
  }, [checkBluetoothState]);

  const connectToPrinter = useCallback(async (device) => {
    if (!BLUETOOTH_ENABLED || !RNBluetoothClassic) {
      return {
        success: false,
        error: "Bluetooth not available on this device",
      };
    }
    try {
      setIsConnecting(true);
      const connection = await RNBluetoothClassic.connectToDevice(
        device.address
      );
      if (connection) {
        setSelectedPrinter(device);
        await AsyncStorage.setItem("selectedPrinter", JSON.stringify(device));
        return { success: true };
      } else {
        throw new Error("Failed to establish connection");
      }
    } catch (error) {
      console.error("Error connecting to device:", error);
      return { success: false, error: error.message };
    } finally {
      setIsConnecting(false);
    }
  }, []);

  const disconnectPrinter = useCallback(async () => {
    if (!BLUETOOTH_ENABLED || !RNBluetoothClassic) {
      return {
        success: false,
        error: "Bluetooth not available on this device",
      };
    }
    try {
      if (selectedPrinter) {
        await RNBluetoothClassic.disconnectFromDevice(selectedPrinter.address);
        setSelectedPrinter(null);
        await AsyncStorage.removeItem("selectedPrinter");
      }
      return { success: true };
    } catch (error) {
      console.error("Error disconnecting device:", error);
      return { success: false, error: error.message };
    }
  }, [selectedPrinter]);

  const refreshBluetoothState = useCallback(async () => {
    if (!BLUETOOTH_ENABLED) return false;
    checkingBluetoothRef.current = false;
    const result = await checkBluetoothState();
    return result;
  }, [checkBluetoothState]);

  const forceRefreshBluetoothState = useCallback(async () => {
    if (!BLUETOOTH_ENABLED) return false;
    checkingBluetoothRef.current = false;
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const result = await checkBluetoothState();
    return result;
  }, [checkBluetoothState]);

  const generateESCPOSCommands = useCallback(
    (receiptData) => {
      const { header, footer } = receiptSettings;
      const {
        serial,
        userName,
        amount,
        items,
        createdAt,
        customerName,
        description,
      } = receiptData;

      let commands = "";
      commands += "\x1B\x40";
      commands += "\x1B\x74\x00";
      commands += "\x1B\x61\x01";
      commands += "\x1D\x21\x11";
      commands += `${header}\n`;
      commands += "\x1D\x21\x00";
      commands += "RECEIPT\n";
      commands += "--------------------------------\n";
      commands += "\x1B\x61\x00";

      const date = createdAt
        ? new Date(createdAt).toLocaleString()
        : new Date().toLocaleString();
      commands += `Receipt#: ${serial || "N/A"}\n`;
      commands += `Date: ${date}\n`;
      commands += `Staff: ${userName || "N/A"}\n`;
      if (customerName && customerName !== "Walk-in Customer") {
        commands += `Customer: ${customerName}\n`;
      }
      commands += "--------------------------------\n";

      if (description && description !== "Waste Collection Service") {
        commands += `${description}\n`;
        commands += "--------------------------------\n";
      }

      if (items && items.length > 0) {
        commands += "ITEMS:\n";
        items.forEach((item) => {
          const itemName = item.name || item.productName || "Unknown Item";
          const itemPrice = item.price || 0;
          const itemQuantity = item.quantity || 1;
          const itemTotal = itemPrice * itemQuantity;
          commands += `${itemName}\n`;
          commands += `  ${itemQuantity} x D${itemPrice.toFixed(
            2
          )} = D${itemTotal.toFixed(2)}\n`;
        });
      } else {
        commands += `Waste Collection Service\n`;
        commands += `  D${(amount || 0).toFixed(2)}\n`;
      }

      commands += "--------------------------------\n";
      commands += "\x1B\x45\x01";
      commands += `TOTAL: D${(amount || 0).toFixed(2)}\n`;
      commands += "\x1B\x45\x00";
      commands += "--------------------------------\n";
      commands += "\x1B\x61\x01";
      commands += `${footer}\n`;
      commands += "\n\n";
      commands += "\x1D\x56\x42\x00";
      return commands;
    },
    [receiptSettings]
  );

  const printViaBluetooth = useCallback(
    async (receiptData) => {
      if (!BLUETOOTH_ENABLED || !RNBluetoothClassic) {
        return {
          success: false,
          error: "Bluetooth not available on this device",
        };
      }
      try {
        if (!selectedPrinter) {
          throw new Error("No printer selected");
        }
        const escPosCommands = generateESCPOSCommands(receiptData);
        await RNBluetoothClassic.writeToDevice(
          selectedPrinter.address,
          escPosCommands
        );
        return { success: true };
      } catch (error) {
        console.error("Error printing via Bluetooth:", error);
        return { success: false, error: error.message };
      }
    },
    [selectedPrinter, generateESCPOSCommands]
  );

  const updateReceiptSettings = async (newSettings) => {
    try {
      const updatedSettings = { ...receiptSettings, ...newSettings };
      setReceiptSettings(updatedSettings);
      await AsyncStorage.setItem(
        "receiptSettings",
        JSON.stringify(updatedSettings)
      );
      return { success: true };
    } catch (error) {
      console.error("Error updating receipt settings:", error);
      return { success: false, error: error.message };
    }
  };

  const generateReceiptHTML = (receiptData) => {
    const { header, footer, showLogo } = receiptSettings;
    const {
      serial,
      userName,
      amount,
      items,
      createdAt,
      location,
      customerName,
      description,
    } = receiptData;
    const date = createdAt
      ? new Date(createdAt).toLocaleString()
      : new Date().toLocaleString();

    return `
      <html>
        <head>
          <style>
            body {
              font-family: 'Courier New', monospace;
              margin: 0;
              padding: 10px;
              max-width: 300px;
              font-size: 12px;
              line-height: 1.2;
            }
            .receipt {
              border: 1px solid #ddd;
              padding: 10px;
            }
            .header {
              text-align: center;
              margin-bottom: 10px;
              border-bottom: 1px dashed #ddd;
              padding-bottom: 10px;
            }
            .logo {
              max-width: 150px;
              margin: 0 auto;
              display: block;
            }
            .title {
              font-size: 16px;
              font-weight: bold;
              margin: 5px 0;
            }
            .subtitle {
              font-size: 12px;
              color: #555;
              margin: 5px 0;
            }
            .info {
              margin: 10px 0;
              font-size: 11px;
            }
            .info-row {
              display: flex;
              justify-content: space-between;
              margin: 3px 0;
            }
            .items {
              margin: 10px 0;
              border-top: 1px dashed #ddd;
              border-bottom: 1px dashed #ddd;
              padding: 10px 0;
            }
            .item {
              display: flex;
              justify-content: space-between;
              margin: 3px 0;
              font-size: 11px;
            }
            .item-details {
              flex: 1;
            }
            .item-price {
              font-weight: bold;
            }
            .total {
              font-weight: bold;
              font-size: 14px;
              margin: 10px 0;
              text-align: right;
            }
            .footer {
              text-align: center;
              margin-top: 10px;
              font-size: 10px;
              color: #555;
            }
            .barcode {
              text-align: center;
              margin: 10px 0;
              font-size: 10px;
            }
            .description {
              margin: 10px 0;
              font-size: 11px;
              font-style: italic;
              color: #666;
            }
          </style>
        </head>
        <body>
          <div class="receipt">
            <div class="header">
              ${
                showLogo
                  ? `<img src="https://via.placeholder.com/150x50?text=Ecotec" class="logo" />`
                  : ""
              }
              <div class="title">${header}</div>
              <div class="subtitle">Receipt</div>
            </div>
            <div class="info">
              <div class="info-row">
                <span>Receipt #:</span>
                <span>${serial || "N/A"}</span>
              </div>
              <div class="info-row">
                <span>Date:</span>
                <span>${date}</span>
              </div>
              <div class="info-row">
                <span>Staff:</span>
                <span>${userName || "N/A"}</span>
              </div>
              ${
                customerName && customerName !== "Walk-in Customer"
                  ? `<div class="info-row"><span>Customer:</span><span>${customerName}</span></div>`
                  : ""
              }
            </div>
            ${
              description && description !== "Waste Collection Service"
                ? `<div class="description">${description}</div>`
                : ""
            }
            <div class="items">
              ${
                items && items.length > 0
                  ? `
                <div class="item-header" style="display: flex; font-weight: bold; padding: 5px 0; border-bottom: 1px solid #ccc;">
                  <div style="flex: 2;">Item Name</div>
                  <div style="flex: 1; text-align: center;">Qty</div>
                  <div style="flex: 1; text-align: right;">Price</div>
                </div>
                ${items
                  .map((item) => {
                    const itemName =
                      item.name || item.productName || "Unknown Item";
                    const itemPrice = item.price || 0;
                    const itemQuantity = item.quantity || 1;
                    const itemTotal = itemPrice * itemQuantity;
                    return `
                      <div class="item" style="display: flex; align-items: center; padding: 3px 0; border-bottom: 1px solid #eee;">
                        <div style="width: 120px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${itemName}</div>
                        <div style="flex: 1; text-align: center;">${itemQuantity}</div>
                        <div style="flex: 1; text-align: right;">D ${itemTotal.toFixed(
                          2
                        )}</div>
                      </div>
                    `;
                  })
                  .join("")}
                `
                  : `
                <div class="item">
                  <div class="item-details">
                    <div>Waste Collection Service</div>
                  </div>
                  <div class="item-price">D ${(amount || 0).toFixed(2)}</div>
                </div>
                `
              }
            </div>
            <div class="total">Total: D ${(amount || 0).toFixed(2)}</div>
            <div class="barcode">${serial || "N/A"}</div>
            <div class="footer">${footer}</div>
          </div>
        </body>
      </html>
    `;
  };

  // 🎯 MAIN PRINT FUNCTION - Updated for Built-in Android Print Service
  const printReceipt = async (receiptData) => {
    try {
      console.log("🖨️ Starting print process for receipt:", receiptData.serial);

      // For Android devices with built-in print service (like Mobiwire MP3 Plus)
      if (Platform.OS === "android") {
        console.log(
          "📱 Android device detected - using built-in print service"
        );

        try {
          // Generate clean HTML optimized for thermal printing
          const html = generateReceiptHTML(receiptData);
          console.log("📄 Generated HTML receipt");

          // Use Android's Default Print Service (the "1 print service on" from your device)
          console.log("🖨️ Sending to Android Default Print Service...");

          const printResult = await Print.printAsync({
            html: html,
            // Optimized settings for built-in thermal printer
            orientation: Print.Orientation.portrait,
            margins: {
              left: 0,
              top: 0,
              right: 0,
              bottom: 0,
            },
            // Let Android automatically use the default print service
            useSystemPrintDialog: false, // Skip dialog, print directly
          });

          console.log("✅ Android Print Service result:", printResult);

          if (printResult) {
            console.log("🎉 Print successful via built-in service!");
            return { success: true, method: "built-in-android-service" };
          }
        } catch (androidPrintError) {
          console.log("❌ Android Print Service failed:", androidPrintError);

          // Fallback: Try with system print dialog (user can select printer)
          try {
            console.log("🔄 Trying with system print dialog...");
            const html = generateReceiptHTML(receiptData);

            const dialogResult = await Print.printAsync({
              html: html,
              useSystemPrintDialog: true, // Show available print services
            });

            if (dialogResult) {
              console.log("✅ Print successful via system dialog");
              return { success: true, method: "android-print-dialog" };
            }
          } catch (dialogError) {
            console.log("❌ Print dialog also failed:", dialogError);
          }
        }
      }

      // Try Bluetooth if enabled and printer is connected
      if (BLUETOOTH_ENABLED && selectedPrinter) {
        console.log("🔵 Trying Bluetooth printer...");
        const bluetoothResult = await printViaBluetooth(receiptData);
        if (bluetoothResult.success) {
          console.log("✅ Bluetooth print successful");
          return { success: true, method: "bluetooth" };
        }
        console.log("❌ Bluetooth print failed:", bluetoothResult.error);
      }

      // Final fallback - save as PDF
      console.log("📄 Falling back to PDF generation...");
      const html = generateReceiptHTML(receiptData);
      const { uri } = await Print.printToFileAsync({ html });
      console.log("✅ PDF generated successfully");
      return { success: true, method: "pdf", uri };
    } catch (error) {
      console.error("❌ Print process failed:", error);
      return { success: false, error: error.message };
    }
  };

  // Test function for debugging
  const testBuiltInPrinter = useCallback(async () => {
    try {
      console.log("🧪 Testing built-in printer...");

      const testReceipt = {
        serial: "#TEST-" + Date.now(),
        userName: "Test User",
        customerName: "Test Customer",
        amount: 25.5,
        items: [{ name: "Test Item", price: 25.5, quantity: 1 }],
        createdAt: new Date(),
        description: "Test Print",
      };

      const result = await printReceipt(testReceipt);
      console.log("🧪 Test result:", result);

      return result;
    } catch (error) {
      console.error("🧪 Test failed:", error);
      return { success: false, error: error.message };
    }
  }, []);

  const saveReceiptAsPDF = async (receiptData) => {
    try {
      const html = generateReceiptHTML(receiptData);
      const { uri } = await Print.printToFileAsync({ html });
      const pdfName = `receipt-${receiptData.serial || Date.now()}.pdf`;
      const pdfUri = FileSystem.documentDirectory + pdfName;
      await FileSystem.moveAsync({ from: uri, to: pdfUri });
      return { success: true, uri: pdfUri };
    } catch (error) {
      console.error("Error saving receipt as PDF:", error);
      return { success: false, error: error.message };
    }
  };

  const shareReceipt = async (receiptData) => {
    try {
      const { success, uri, error } = await saveReceiptAsPDF(receiptData);
      if (!success) throw new Error(error);
      await shareAsync(uri, {
        mimeType: "application/pdf",
        dialogTitle: "Share Receipt",
        UTI: "com.adobe.pdf",
      });
      return { success: true };
    } catch (error) {
      console.error("Error sharing receipt:", error);
      return { success: false, error: error.message };
    }
  };

  return (
    <PrinterContext.Provider
      value={{
        receiptSettings,
        updateReceiptSettings,
        printReceipt,
        saveReceiptAsPDF,
        shareReceipt,
        generateReceiptHTML,
        testBuiltInPrinter, // Add test function

        // Bluetooth functionality - disabled for Android 8
        bluetoothEnabled: BLUETOOTH_ENABLED,
        bluetoothSupported: BLUETOOTH_ENABLED, // Add this for UI
        bluetoothDevices: BLUETOOTH_ENABLED ? bluetoothDevices : [],
        selectedPrinter: BLUETOOTH_ENABLED ? selectedPrinter : null,
        isBluetoothEnabled: BLUETOOTH_ENABLED ? isBluetoothEnabled : false,
        isScanning: BLUETOOTH_ENABLED ? isScanning : false,
        isConnecting: BLUETOOTH_ENABLED ? isConnecting : false,
        isCheckingBluetooth: BLUETOOTH_ENABLED ? isCheckingBluetooth : false,
        bluetoothPermissionsGranted: BLUETOOTH_ENABLED
          ? bluetoothPermissionsGranted
          : false,
        isInitialized,
        scanForPrinters,
        connectToPrinter,
        disconnectPrinter,
        printViaBluetooth,
        initializeBluetooth,
        refreshBluetoothState,
        forceRefreshBluetoothState,
        generateESCPOSCommands,
      }}
    >
      {children}
    </PrinterContext.Provider>
  );
};
