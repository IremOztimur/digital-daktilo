'use client';

import dynamic from 'next/dynamic';

// Everything here depends on what this browser has stored, so there is nothing to render on the server.
const Daktilo = dynamic(() => import('./Daktilo'), {
  ssr: false,
  loading: () => <main className="room" aria-busy="true" />,
});

export default function Room() {
  return <Daktilo />;
}
