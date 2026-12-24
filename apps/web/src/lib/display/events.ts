/** Sent to the window when the count of unseen notifications grows, or to show a sample flash. */
export const NOTIFICATION_ARRIVED = "crm:notification-arrived";

export const announceNotification = () => window.dispatchEvent(new Event(NOTIFICATION_ARRIVED));
