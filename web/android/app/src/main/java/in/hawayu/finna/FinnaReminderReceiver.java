package in.hawayu.finna;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

/**
 * Receives local exam reminder alarms and device boot/app-update broadcasts to
 * keep saved exam countdown reminders active without requiring exact-alarm permissions.
 */
public final class FinnaReminderReceiver extends BroadcastReceiver {
    private static final String TAG = "FinnaReminderReceiver";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) {
            return;
        }
        String action = intent.getAction();
        if (action == null) {
            return;
        }

        try {
            if (FinnaReminderScheduler.ACTION_EXAM_REMINDER.equals(action)) {
                String examId = intent.getStringExtra(FinnaReminderScheduler.EXTRA_EXAM_ID);
                String examTitle = intent.getStringExtra(FinnaReminderScheduler.EXTRA_EXAM_TITLE);
                String examDate = intent.getStringExtra(FinnaReminderScheduler.EXTRA_EXAM_DATE);
                String route = intent.getStringExtra(FinnaReminderScheduler.EXTRA_FINNA_ROUTE);
                int leadDay = intent.getIntExtra(FinnaReminderScheduler.EXTRA_LEAD_DAY, 0);
                FinnaReminderScheduler.showReminderNotification(
                    context,
                    examId,
                    examTitle,
                    examDate,
                    route,
                    leadDay
                );
            } else if (
                Intent.ACTION_BOOT_COMPLETED.equals(action) ||
                Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
            ) {
                FinnaReminderScheduler.rescheduleAll(context);
            }
        } catch (Exception e) {
            Log.e(TAG, "Error handling reminder broadcast: " + action, e);
        }
    }
}
