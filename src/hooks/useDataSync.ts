import { useEffect, useRef } from 'react';

export function useDataSync(events: string[], callback: () => void) {
  const savedCallback = useRef(callback);

  useEffect(() => {
    savedCallback.current = callback;
  }, [callback]);

  useEffect(() => {
    const handleUpdate = () => {
      savedCallback.current();
    };

    events.forEach(event => {
      window.addEventListener(event, handleUpdate);
    });

    return () => {
      events.forEach(event => {
        window.removeEventListener(event, handleUpdate);
      });
    };
  }, [events]);
}
