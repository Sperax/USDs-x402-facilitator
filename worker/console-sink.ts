import type { LogSink } from '../src/logger.js';

/** Workers Logs reads console output and keeps its level. */
export const consoleSink: LogSink = (line, severity) => {
  if (severity === 'error') console.error(line);
  else if (severity === 'warn') console.warn(line);
  else console.log(line);
};
