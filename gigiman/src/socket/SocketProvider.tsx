import React, { createContext, useContext, useEffect } from "react";
import { DeviceEventEmitter } from "react-native";
import { socket } from "@/socket/socket";
import { SOCKET_URL } from "@/utils/config/env";
import { AuthContext } from "@/context/AuthContext";
import { UserRole } from "@/utils/enums/CommonEnum";
import AsyncStorage from "@react-native-async-storage/async-storage";
const SocketContext = createContext(socket);

export const SocketProvider = ({ children }: any) => {
  const { userToken } = useContext(AuthContext);

  useEffect(() => {
    if (!userToken) {
      socket.disconnect();
      return;
    }

    socket.auth = { token: userToken };

    // ✅ Shared registration logic — runs on first connect AND every reconnect
    const registerProvider = async () => {
      const providerId = await AsyncStorage.getItem("providerId");
      const role = await AsyncStorage.getItem("userRole");

      if (!providerId || !role) return;

      if (role === UserRole.SINGLE_EMPLOYEE) {
        socket.emit("register-employee", { employeeId: providerId });
      }
      if (role === UserRole.MULTI_EMPLOYEE) {
        socket.emit("register-team", { teamId: providerId });
      }
      if (role === UserRole.TOOL_SHOP) {
        socket.emit("register-toolshop", { shopId: providerId });
      }

      // Rejoin active booking tracking room if one exists
      const activeBookingId = await AsyncStorage.getItem("activeBookingId");
      if (activeBookingId) {
        socket.emit("join-tracking", { bookingId: activeBookingId });
      }
    };

    let connectedOnce = false;
    const onConnect = () => {
      console.log("[SocketProvider] Connected:", socket.id);
      void registerProvider().catch(() => {});
      if (connectedOnce) DeviceEventEmitter.emit("socket:reconnected");
      connectedOnce = true;
    };

    const onDisconnect = (reason: string) => {
      console.log("[SocketProvider] Disconnected:", reason);
    };

    const onError = (err: any) => {
      console.log("[SocketProvider] Connect error:", err?.message || err, "url:", SOCKET_URL, "type:", err?.type, "desc:", err?.description?.message || err?.description);
    };

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("connect_error", onError);
    socket.connect();

    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("connect_error", onError);
      socket.disconnect();
    };
  }, [userToken]);

  return (
    <SocketContext.Provider value={socket}>
      {children}
    </SocketContext.Provider>
  );
};

export const useSocket = () => useContext(SocketContext);
