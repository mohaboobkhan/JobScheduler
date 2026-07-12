import cronParser from 'cron-parser';

/**
 * Calculates the next run time for a cron expression.
 * @param cronExpression Standard 5-field or 6-field cron expression
 * @param fromDate Date to calculate from (defaults to now)
 */
export function getNextCronRunDate(cronExpression: string, fromDate: Date = new Date()): Date {
  try {
    const interval = cronParser.parseExpression(cronExpression, { currentDate: fromDate });
    return interval.next().toDate();
  } catch (error: any) {
    throw new Error(`Invalid cron expression: ${error.message}`);
  }
}

/**
 * Validates whether a string is a valid cron expression.
 */
export function isValidCronExpression(cronExpression: string): boolean {
  try {
    cronParser.parseExpression(cronExpression);
    return true;
  } catch {
    return false;
  }
}
