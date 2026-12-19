import { useEffect, useRef, useState } from 'react';

const RETRY_MS = 2000;

function getWsBase() {
  if (import.meta.env.VITE_WS_URL) return import.meta.env.VITE_WS_URL;
  const apiUrl = import.meta.env.VITE_API_URL;
  if (apiUrl && /^https?:\/\//i.test(apiUrl)) {
    return `${apiUrl.replace(/^http/i, 'ws').replace(/\/+$/, '')}/ws/monitor`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/api/ws/monitor`;
}

function readToken() {
  try {
    return localStorage.getItem('token');
  } catch {
    return null;
  }
}

// Connects to the live monitor feed for one patient and keeps the latest
// status in state. Reconnects automatically if the connection drops.
// Pass patientId only for caregivers and admins; omit it for patients.
export default function useLiveMonitor(patientId = null) {
  const [status, setStatus] = useState(null);
  const [connected, setConnected] = useState(false);
  const [fallEvent, setFallEvent] = useState(null);
  const [error, setError] = useState('');

  const socketRef = useRef(null);
  const retryRef = useRef(null);
  const closedByUsRef = useRef(false);

  useEffect(() => {
    closedByUsRef.current = false;

    const connect = () => {
      const token = readToken();
      if (!token) {
        setError('Not logged in.');
        return;
      }

      const params = new URLSearchParams({ token });
      if (patientId) params.set('patient_id', String(patientId));

      const ws = new WebSocket(`${getWsBase()}?${params.toString()}`);
      socketRef.current = ws;

      ws.onopen = () => {
        setConnected(true);
        setError('');
      };

      ws.onmessage = (event) => {
        let message;
        try {
          message = JSON.parse(event.data);
        } catch {
          return;
        }

        if (message.type === 'event' && message.event === 'fall_detected') {
          setFallEvent({ ...message, received_at: Date.now() });
          return;
        }

        if (message.type === 'status') {
          setStatus(message);
        }
      };

      ws.onclose = (event) => {
        setConnected(false);

        if (closedByUsRef.current) return;

        // 1008 means the server refused us (token or access), so retrying won't help
        if (event.code === 1008) {
          setError(event.reason || 'Access refused.');
          return;
        }

        setError('Live connection lost. Reconnecting…');
        retryRef.current = setTimeout(connect, RETRY_MS);
      };
    };

    connect();

    return () => {
      closedByUsRef.current = true;
      clearTimeout(retryRef.current);
      if (socketRef.current) socketRef.current.close();
    };
  }, [patientId]);

  return { status, connected, fallEvent, error };
}