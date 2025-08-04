import "react-native-gesture-handler";
import React from "react";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { NavigationContainer } from "@react-navigation/native";
import { AuthProvider } from "./src/contexts/AuthContext";
import { ThemeProvider } from "./src/contexts/ThemeContext";
import { ToastProvider } from "./src/contexts/ToastContext";
import { LocationProvider } from "./src/contexts/LocationContext";
import { PrinterProvider } from "./src/contexts/PrinterContext";
import RootNavigator from "./src/navigation/RootNavigator";

// Import and initialize Sentry BEFORE everything else
import * as Sentry from "@sentry/react-native";

console.log("🔥 APP.JS IS RUNNING - This is the main entry point!");
console.log("🔥 APP.JS - Sentry imported:", !!Sentry);
console.log("🔥 APP.JS - About to initialize Sentry...");

// Initialize Sentry
Sentry.init({
  dsn: "https://81511de13db4285c20d7a0f7ff5dc764@o4509719927521280.ingest.us.sentry.io/4509719929094144",
  debug: false, // Set to false for production
  environment: "production",

  // Enhanced configuration for better reliability
  enableAutoSessionTracking: true,
  sessionTrackingIntervalMillis: 30000,
  enableOutOfMemoryTracking: false, // Disable for Android 8.1 compatibility
  enableNativeCrashHandling: true,
  enableAutoPerformanceTracing: false,

  beforeSend(event, hint) {
    // Add device context for debugging
    event.contexts = event.contexts || {};
    event.contexts.device_info = {
      is_mobiwire_compatible: true,
      android_81_fix: "applied",
      permission_crash_fix: "enabled",
    };

    event.contexts.app_info = {
      is_expo_prebuild: true,
      entry_point: "App.js",
      initialization_time: new Date().toISOString(),
    };

    return event;
  },

  beforeSendTransaction(transaction) {
    console.log("📦 APP.JS BEFORE SEND TRANSACTION:", transaction.name);
    return transaction;
  },
});

console.log("✅ APP.JS - Sentry initialized successfully");

// Add global error handler for permission crashes
const originalConsoleError = console.error;
console.error = (...args) => {
  const errorMessage = args.join(" ");
  if (
    errorMessage.includes("requestPermissions") ||
    errorMessage.includes("PackageManager") ||
    errorMessage.includes("buildRequestPermissionsIntent")
  ) {
    Sentry.captureException(
      new Error(`Android 8.1 Permission Error: ${errorMessage}`)
    );
  }
  originalConsoleError(...args);
};

// Wrap your main App component with Sentry
function AppComponent() {
  console.log("🔥 APP.JS - App component rendering");

  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AuthProvider>
          <LocationProvider>
            <PrinterProvider>
              <ToastProvider>
                <NavigationContainer>
                  <StatusBar style="auto" />
                  <RootNavigator />
                </NavigationContainer>
              </ToastProvider>
            </PrinterProvider>
          </LocationProvider>
        </AuthProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

// Export the Sentry-wrapped component
export default Sentry.wrap(AppComponent);
