import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { WifiOff, Wifi } from 'lucide-react';
import { useNetworkStatus } from '../hooks/useNetworkStatus';

/**
 * OfflineIndicator component
 * Shows a simple text message in the header when the user is offline
 * Automatically hides when connection is restored
 */
export default function OfflineIndicator() {
  const isOnline = useNetworkStatus();
  const [showReconnected, setShowReconnected] = React.useState(false);
  React.useEffect(() => {
    let timer;
    const showOnline = () => {
      setShowReconnected(true);
      clearTimeout(timer);
      timer = setTimeout(() => {
        setShowReconnected(false);
      }, 3000);
    };
    const hideOnline = () => {
      clearTimeout(timer);
      setShowReconnected(false);
    };
    window.addEventListener('online', showOnline);
    window.addEventListener('offline', hideOnline);
    return () => {
      window.removeEventListener('online', showOnline);
      window.removeEventListener('offline', hideOnline);
      clearTimeout(timer);
    };
  }, []);

  return (
    <AnimatePresence mode="wait">
      {!isOnline && (
        <motion.div
          key="offline"
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.9 }}
          transition={{ duration: 0.2 }}
          className="flex items-center gap-1.5"
        >
          <WifiOff className="w-4 h-4 text-warning" />
          <p className="text-sm font-medium text-warning">
            Offline
          </p>
        </motion.div>
      )}
      
      {showReconnected && isOnline && (
        <motion.div
          key="online"
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.9 }}
          transition={{ duration: 0.2 }}
          className="flex items-center gap-1.5"
        >
          <Wifi className="w-4 h-4 text-success" />
          <p className="text-sm font-medium text-success">
            Online
          </p>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
