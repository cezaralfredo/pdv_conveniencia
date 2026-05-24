import { useEffect, useRef } from 'react';

/**
 * Subscribes to one or more window CustomEvents and calls callback when any fires.
 * Events that fire within 50ms of each other are coalesced into a single callback
 * invocation, preventing cascading re-renders when multiple models update at once.
 */
export function useDataSync(events: string[], callback: () => void) {
  const savedCallback = useRef(callback);

  useEffect(() => {
    savedCallback.current = callback;
  }, [callback]);

  // Stable key so the effect only re-runs when the events array actually changes
  const eventsKey = events.join(',');

  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout>;

    const handleUpdate = () => {
      clearTimeout(timeout);
      timeout = setTimeout(() => savedCallback.current(), 50);
    };

    events.forEach(event => window.addEventListener(event, handleUpdate));

    return () => {
      clearTimeout(timeout);
      events.forEach(event => window.removeEventListener(event, handleUpdate));
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventsKey]);
}
