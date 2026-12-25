import React from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import AppLockBootstrapScreen from "./AppLockBootstrapScreen";

export default function SecurityRoute({ children }) {
  const { currentUser, isSecurityVerified, authLoading } = useAuth();

  if (authLoading) return <AppLockBootstrapScreen />;
  if (!currentUser) return <Navigate to="/login" replace />;
  if (isSecurityVerified) return <Navigate to="/" replace />;
  return children;
}
