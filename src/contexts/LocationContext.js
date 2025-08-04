"use client";
import { createContext, useState, useEffect, useContext } from "react";
import * as Location from "expo-location";
import { Platform, Alert } from "react-native";
import * as Sentry from "@sentry/react-native";
import {
  doc,
  setDoc,
  serverTimestamp,
  addDoc,
  collection,
} from "firebase/firestore";
import { firestoreDb } from "../config/firebase";
import { AuthContext } from "./AuthContext";
import { AppState } from "react-native";

export const LocationContext = createContext();

export const LocationProvider = ({ children }) => {
  const { user } = useContext(AuthContext);
  const [location, setLocation] = useState(null);
  const [address, setAddress] = useState("");
  const [isTracking, setIsTracking] = useState(false);
  const [locationPermission, setLocationPermission] = useState(null);
  const [isUpdatingLocation, setIsUpdatingLocation] = useState(false);
  const [locationSubscription, setLocationSubscription] = useState(null);
  const [isAndroid81Device, setIsAndroid81Device] = useState(false);

  // Detect Android 8.1 / Mobiwire device
  useEffect(() => {
    const checkDevice = () => {
      const isAndroid81 = Platform.OS === "android" && Platform.Version === 27;
      const isMobiwireDevice =
        Platform.OS === "android" && Platform.Version <= 27;
      setIsAndroid81Device(isAndroid81 || isMobiwireDevice);

      if (isAndroid81 || isMobiwireDevice) {
        console.log(
          "🚨 Detected Android 8.1/Mobiwire device - Using ultra-safe mode"
        );
        Sentry.captureMessage(
          "Android 8.1 device detected - safe mode enabled",
          "info"
        );
      }
    };

    checkDevice();
  }, []);

  // ULTRA-SAFE: Delay auto-tracking and make it optional
  useEffect(() => {
    if (user && !isAndroid81Device) {
      // Only auto-start on modern devices
      console.log("Modern device detected - starting auto tracking");
      setTimeout(() => {
        startAutoTrackingSafely();
      }, 2000);
    } else if (user && isAndroid81Device) {
      // For Android 8.1, just mark as available but don't auto-track
      console.log(
        "Android 8.1 device - skipping auto tracking to prevent crash"
      );
      setTimeout(() => {
        markAsAvailableButNotTracking();
      }, 1000);
    }

    return () => {
      stopTracking();
    };
  }, [user, isAndroid81Device]);

  // Handle app state changes (foreground/background)
  useEffect(() => {
    const handleAppStateChange = (nextAppState) => {
      console.log("App state changed to:", nextAppState);
      if (nextAppState === "active" && user && !isAndroid81Device) {
        // Only auto-restart on modern devices
        setTimeout(() => {
          startAutoTrackingSafely();
        }, 1000);
      } else if (nextAppState === "background" || nextAppState === "inactive") {
        markAsOffline();
      }
    };

    const subscription = AppState.addEventListener(
      "change",
      handleAppStateChange
    );
    return () => subscription?.remove();
  }, [user, isAndroid81Device]);

  // Mark as available but not tracking (for Android 8.1)
  const markAsAvailableButNotTracking = async () => {
    if (!user) return;

    try {
      await setDoc(
        doc(firestoreDb, "POS-user-locations", user.uid),
        {
          userId: user.uid,
          isTracking: false,
          isOnline: true,
          isAndroid81Device: true,
          requiresManualLocationSetup: true,
          lastUpdated: serverTimestamp(),
        },
        { merge: true }
      );
      console.log("Android 8.1 device marked as available but not tracking");
    } catch (error) {
      console.error("Error marking device as available:", error);
    }
  };

  // ULTRA-SAFE permission request
  const requestLocationPermissionUltraSafe = async () => {
    try {
      console.log("Requesting location permission (ultra-safe mode)...");

      if (isAndroid81Device) {
        console.log("Android 8.1 detected - using manual permission approach");

        // Don't request permissions automatically on Android 8.1
        // Instead, show instructions to user
        Alert.alert(
          "Location Setup Required",
          'For this device, please enable location manually:\n\n1. Go to Settings\n2. Apps → Ecotec POS\n3. Permissions → Location\n4. Select "Allow"\n\nThen restart the app.',
          [
            {
              text: "I'll do it later",
              onPress: () => {
                setLocationPermission("manual_setup_required");
                return false;
              },
            },
            {
              text: "Check Permission",
              onPress: async () => {
                // Just check, don't request
                try {
                  const { status } =
                    await Location.getForegroundPermissionsAsync();
                  setLocationPermission(status);
                  if (status === "granted") {
                    Alert.alert(
                      "Success!",
                      "Location permission is enabled. You can now use location features."
                    );
                    return true;
                  } else {
                    Alert.alert(
                      "Not Yet",
                      "Please enable location permission in Settings first."
                    );
                    return false;
                  }
                } catch (error) {
                  console.log("Error checking permission:", error);
                  return false;
                }
              },
            },
          ]
        );

        return false; // Don't auto-track on Android 8.1
      }

      // Standard permission request for modern devices
      const { status: currentStatus } =
        await Location.getForegroundPermissionsAsync();
      console.log("Current permission status:", currentStatus);

      if (currentStatus === "granted") {
        setLocationPermission("granted");
        return true;
      }

      // Request permission
      const { status } = await Location.requestForegroundPermissionsAsync();
      console.log("Permission request result:", status);
      setLocationPermission(status);
      return status === "granted";
    } catch (error) {
      console.error("Error requesting location permission:", error);
      Sentry.captureException(
        new Error(`Location Permission Error: ${error.message}`)
      );
      setLocationPermission("error");
      return false;
    }
  };

  const requestLocationPermission = async () => {
    return await requestLocationPermissionUltraSafe();
  };

  const startAutoTrackingSafely = async () => {
    if (!user || isTracking) return;

    console.log("Starting auto location tracking safely for user:", user.uid);

    try {
      // For Android 8.1, don't auto-request permissions
      if (isAndroid81Device) {
        console.log("Android 8.1 device - skipping auto permission request");
        await markAsAvailableButNotTracking();
        return;
      }

      // Request permission if not already granted
      const hasPermission = await requestLocationPermission();
      if (!hasPermission) {
        console.log("Location permission not granted, cannot track");
        await markAsOffline();
        return;
      }

      setIsTracking(true);

      // Get initial location
      await updateUserLocationSafely();

      // Start continuous location tracking
      try {
        const subscription = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.Balanced,
            timeInterval: 60000, // 1 minute
            distanceInterval: 100, // 100 meters
          },
          async (newLocation) => {
            console.log("New location received:", newLocation);
            await handleLocationUpdate(newLocation);
          }
        );

        setLocationSubscription(subscription);
        console.log("Location tracking started successfully");
      } catch (trackingError) {
        console.log("Location tracking setup failed:", trackingError);
        Sentry.captureException(
          new Error(`Location Tracking Setup Error: ${trackingError.message}`)
        );
        await markAsOffline();
      }
    } catch (error) {
      console.error("Error starting auto tracking:", error);
      Sentry.captureException(
        new Error(`Auto Tracking Error: ${error.message}`)
      );
      await markAsOffline();
    }
  };

  // Manual location enable for Android 8.1 users
  const enableLocationManually = async () => {
    if (!isAndroid81Device) {
      return await startAutoTrackingSafely();
    }

    try {
      // Check if permission is now granted
      const { status } = await Location.getForegroundPermissionsAsync();
      if (status === "granted") {
        setLocationPermission("granted");
        await startAutoTrackingSafely();
        Alert.alert("Success!", "Location tracking is now enabled.");
        return true;
      } else {
        Alert.alert(
          "Permission Required",
          "Please enable location permission in Settings first:\n\nSettings > Apps > Ecotec POS > Permissions > Location > Allow"
        );
        return false;
      }
    } catch (error) {
      console.error("Error enabling location manually:", error);
      Alert.alert("Error", "Could not enable location. Please try again.");
      return false;
    }
  };

  const stopTracking = async () => {
    console.log("Stopping location tracking");
    if (locationSubscription) {
      try {
        locationSubscription.remove();
        setLocationSubscription(null);
      } catch (error) {
        console.log("Error removing location subscription:", error);
      }
    }
    setIsTracking(false);
    await markAsOffline();
  };

  const markAsOffline = async () => {
    if (!user) return;
    try {
      await setDoc(
        doc(firestoreDb, "POS-user-locations", user.uid),
        {
          userId: user.uid,
          isTracking: false,
          isOnline: false,
          lastUpdated: serverTimestamp(),
        },
        { merge: true }
      );
      console.log("User marked as offline");
    } catch (error) {
      console.error("Error marking user as offline:", error);
    }
  };

  const handleLocationUpdate = async (newLocation) => {
    if (!user || isUpdatingLocation) return;
    setIsUpdatingLocation(true);

    try {
      setLocation(newLocation);

      const addressResult = await getAddressFromCoordinates(
        newLocation.coords.latitude,
        newLocation.coords.longitude
      );
      setAddress(addressResult);

      await saveLocationToFirebase(newLocation, addressResult);
      console.log("Location updated successfully");
    } catch (error) {
      console.error("Error handling location update:", error);
    } finally {
      setIsUpdatingLocation(false);
    }
  };

  const getAddressFromCoordinates = async (latitude, longitude) => {
    try {
      const result = await Location.reverseGeocodeAsync({
        latitude,
        longitude,
      });

      if (result && result.length > 0) {
        const addr = result[0];
        const addressParts = [
          addr.streetNumber,
          addr.street,
          addr.district,
          addr.city,
          addr.region,
        ].filter(Boolean);
        return addressParts.join(", ") || "Unknown location";
      }
      return "Unknown location";
    } catch (error) {
      console.error("Error getting address:", error);
      return "Unknown location";
    }
  };

  const saveLocationToFirebase = async (locationData, addressString) => {
    if (!user) return;

    try {
      const locationDoc = {
        userId: user.uid,
        latitude: locationData.coords.latitude,
        longitude: locationData.coords.longitude,
        accuracy: locationData.coords.accuracy,
        altitude: locationData.coords.altitude,
        speed: locationData.coords.speed,
        heading: locationData.coords.heading,
        address: addressString,
        timestamp: locationData.timestamp,
        lastUpdated: serverTimestamp(),
        isTracking: true,
        isOnline: true,
      };

      await setDoc(
        doc(firestoreDb, "POS-user-locations", user.uid),
        locationDoc,
        { merge: true }
      );

      await addDoc(collection(firestoreDb, "POS-location-history"), {
        ...locationDoc,
        createdAt: serverTimestamp(),
      });

      console.log("Location saved to Firebase successfully");
    } catch (error) {
      console.error("Error saving location to Firebase:", error);
    }
  };

  const updateUserLocationSafely = async () => {
    if (!user || (locationPermission !== "granted" && !isAndroid81Device))
      return;

    try {
      console.log("Getting current location safely...");
      const currentLocation = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
        timeout: 20000, // 20 second timeout
      });
      await handleLocationUpdate(currentLocation);
    } catch (error) {
      console.error("Error getting current location:", error);
    }
  };

  const updateUserLocation = updateUserLocationSafely;

  const getCurrentLocation = async () => {
    try {
      if (isAndroid81Device && locationPermission !== "granted") {
        Alert.alert(
          "Location Required",
          'Please enable location permission first using the "Enable Location" button.'
        );
        return null;
      }

      if (locationPermission !== "granted" && !isAndroid81Device) {
        const granted = await requestLocationPermission();
        if (!granted) return null;
      }

      const currentLocation = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
        timeout: 20000,
      });

      const addressResult = await getAddressFromCoordinates(
        currentLocation.coords.latitude,
        currentLocation.coords.longitude
      );

      return {
        ...currentLocation,
        address: addressResult,
      };
    } catch (error) {
      console.error("Error getting current location:", error);
      return null;
    }
  };

  return (
    <LocationContext.Provider
      value={{
        location,
        address,
        isTracking,
        locationPermission,
        isUpdatingLocation,
        isAndroid81Device,
        updateUserLocation,
        getCurrentLocation,
        requestLocationPermission,
        enableLocationManually, // New function for Android 8.1 users
      }}
    >
      {children}
    </LocationContext.Provider>
  );
};
