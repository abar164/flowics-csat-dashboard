// Preview: same config as the live dashboard plus the Trends targets.
export * from '../../js/config.js';
import { GOALS as BASE } from '../../js/config.js';
export const GOALS = { ...BASE, trends: { frtMinutes: 5, resolutionHours: 8, reopenRate: 20, surveyResponse: 35, backlog: 20 } };
