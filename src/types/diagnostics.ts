import type { Protocol } from './sessions.ts';
export type Severity = 'TRACE' | 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';
export type DiagnosticMode = 'OFF' | 'NORMAL' | 'VERBOSE' | 'TRACE';
export interface LogInput {
  message: string;
  severity: Severity;
  component: string;
  stage: string;
  cameraId?: string;
  cameraName?: string;
  sourceId?: string;
  sensorId?: string;
  sessionId?: string;
  protocol?: Protocol;
  errorCode?: string;
  origin?: 'internal' | 'native' | 'unknown';
  details?: unknown;
}
export interface LogRecord extends LogInput { timestamp: string }
