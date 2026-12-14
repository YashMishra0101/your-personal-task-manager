import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App.jsx";
import "./index.css";
import { TaskProvider } from "./context/TaskContext";
import { NoteProvider } from "./context/NoteContext";
import { StopwatchProvider } from "./context/StopwatchContext";
import { AuthProvider } from "./context/AuthContext";
import { UIProvider } from "./context/UIContext";
import { AppLockProvider } from "./context/AppLockContext";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <AppLockProvider>
          <NoteProvider>
            <StopwatchProvider>
              <TaskProvider>
                <UIProvider>
                  <App />
                </UIProvider>
              </TaskProvider>
            </StopwatchProvider>
          </NoteProvider>
        </AppLockProvider>
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>
);