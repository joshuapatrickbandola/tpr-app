import type { ReactNode } from 'react';

/** The real app locks after 5 minutes unused. The demo has nothing private, so it never does. */
export const Lock = ({ children }: { children: ReactNode }) => <>{children}</>;
export const ChangePin = () => null;
