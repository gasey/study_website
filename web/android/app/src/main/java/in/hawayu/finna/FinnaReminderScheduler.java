package in.hawayu.finna;

import android.Manifest;
import android.app.Activity;
import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.util.Log;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Play-Store-safe local notification scheduler for Finna exam countdown milestones.
 * Uses inexact doze-friendly alarms (setAndAllowWhileIdle) without SCHEDULE_EXACT_ALARM
 * or USE_EXACT_ALARM, persisted in SharedPreferences so reminders survive device reboots.
 */
public final class FinnaReminderScheduler {
    private static final String TAG = "FinnaReminderScheduler";

    public static final String CHANNEL_ID = "finna_exam_reminders";
    public static final String CHANNEL_NAME = "Exam Countdown Reminders";
    public static final String CHANNEL_DESCRIPTION = "Countdown reminders for your saved exam dates.";

    public static final String ACTION_EXAM_REMINDER = "in.hawayu.finna.ACTION_EXAM_REMINDER";
    public static final String EXTRA_FINNA_ROUTE = "finna_route";
    public static final String EXTRA_EXAM_ID = "exam_id";
    public static final String EXTRA_EXAM_TITLE = "exam_title";
    public static final String EXTRA_EXAM_DATE = "exam_date";
    public static final String EXTRA_LEAD_DAY = "lead_day";

    private static final String APP_ORIGIN = "https://study.hawayu.in";
    private static final String APP_HOST = "study.hawayu.in";
    private static final String PREFS_NAME = "finna_exam_reminders_prefs";
    private static final String EXAM_KEY_PREFIX = "exam:";
    private static final String KEY_PERMISSION_REQUESTED = "meta:permission_requested";
    private static final int[] STANDARD_LEAD_DAYS = new int[] { 30, 14, 7, 3, 1, 0 };
    private static final Pattern ISO_DATE_PATTERN = Pattern.compile("^(\\d{4})-(\\d{2})-(\\d{2})$");

    private FinnaReminderScheduler() {}

    public static void ensureNotificationChannel(Context context) {
        if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) {
            return;
        }
        NotificationChannel existing = manager.getNotificationChannel(CHANNEL_ID);
        if (existing != null) {
            return;
        }
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            CHANNEL_NAME,
            NotificationManager.IMPORTANCE_DEFAULT
        );
        channel.setDescription(CHANNEL_DESCRIPTION);
        manager.createNotificationChannel(channel);
    }

    public static boolean hasNotificationPermission(Context context) {
        if (context == null) {
            return false;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            int granted = ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS);
            if (granted != PackageManager.PERMISSION_GRANTED) {
                return false;
            }
        }
        return NotificationManagerCompat.from(context).areNotificationsEnabled();
    }

    public static boolean hasRequestedNotificationPermission(Context context) {
        if (context == null) {
            return false;
        }
        return getPrefs(context).getBoolean(KEY_PERMISSION_REQUESTED, false);
    }

    public static void markNotificationPermissionRequested(Context context) {
        if (context == null) {
            return;
        }
        getPrefs(context).edit().putBoolean(KEY_PERMISSION_REQUESTED, true).apply();
    }

    public static String getNotificationPermissionStatus(Activity activity) {
        if (activity == null) {
            return "unsupported";
        }
        try {
            boolean notificationsEnabled = NotificationManagerCompat.from(activity).areNotificationsEnabled();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                int perm = ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS);
                if (perm == PackageManager.PERMISSION_GRANTED) {
                    return notificationsEnabled ? "granted" : "denied";
                }
                if (!hasRequestedNotificationPermission(activity)) {
                    return "prompt";
                }
                if (ActivityCompat.shouldShowRequestPermissionRationale(activity, Manifest.permission.POST_NOTIFICATIONS)) {
                    return "prompt";
                }
                return "denied";
            }
            return notificationsEnabled ? "granted" : "denied";
        } catch (Exception e) {
            Log.w(TAG, "Unable to inspect notification permission status", e);
            return "unsupported";
        }
    }

    public static int requestCodeFor(String examId, int leadDay) {
        int raw = (examId + ":" + leadDay).hashCode();
        int nonNegative = raw & 0x7fffffff;
        return (nonNegative % 1_000_000) + 10_000;
    }

    public static String sanitizeRouteOrNull(String rawRoute) {
        if (rawRoute == null) {
            return null;
        }
        String trimmed = rawRoute.trim();
        if (trimmed.isEmpty() || !trimmed.startsWith("/") || trimmed.startsWith("//")) {
            return null;
        }
        if (
            trimmed.contains("..") ||
            trimmed.contains("\\") ||
            trimmed.contains("://") ||
            trimmed.indexOf('\r') >= 0 ||
            trimmed.indexOf('\n') >= 0 ||
            trimmed.indexOf('\0') >= 0
        ) {
            return null;
        }
        try {
            Uri parsed = Uri.parse(APP_ORIGIN + trimmed);
            if (!"https".equalsIgnoreCase(parsed.getScheme()) || !APP_HOST.equalsIgnoreCase(parsed.getHost())) {
                return null;
            }
            return trimmed;
        } catch (Exception e) {
            return null;
        }
    }

    public static String sanitizeRoute(String rawRoute, String fallbackExamId) {
        String safe = sanitizeRouteOrNull(rawRoute);
        if (safe != null) {
            return safe;
        }
        if (fallbackExamId != null && !fallbackExamId.trim().isEmpty()) {
            return "/exams/" + Uri.encode(fallbackExamId.trim());
        }
        return "/";
    }

    public static JSONObject scheduleFromJson(Context context, String payloadJson) {
        if (context == null) {
            return errorJson("Context unavailable");
        }
        if (payloadJson == null || payloadJson.trim().isEmpty()) {
            return errorJson("Empty reminder payload");
        }
        try {
            JSONObject input = new JSONObject(payloadJson);
            String examId = input.optString("examId", "").trim();
            if (examId.isEmpty()) {
                return errorJson("Missing examId");
            }
            String examTitle = input.optString("examTitle", "").trim();
            if (examTitle.isEmpty()) {
                examTitle = examId;
            }
            String examDate = input.optString("examDate", "").trim();
            int[] dateParts = parseIsoDate(examDate);
            if (dateParts == null) {
                return errorJson("Invalid examDate");
            }
            String route = sanitizeRoute(input.optString("route", ""), examId);
            int hour = clampInt(input.optInt("hour", 9), 0, 23);
            int minute = clampInt(input.optInt("minute", 0), 0, 59);
            List<Integer> leadDays = parseLeadDays(input.optJSONArray("leadDays"));

            ensureNotificationChannel(context);
            cancelForExam(context, examId);

            if (leadDays.isEmpty()) {
                return okJson(0);
            }

            JSONObject normalized = new JSONObject();
            normalized.put("examId", examId);
            normalized.put("examTitle", examTitle);
            normalized.put("examDate", examDate);
            normalized.put("route", route);
            JSONArray leadArr = new JSONArray();
            for (int day : leadDays) {
                leadArr.put(day);
            }
            normalized.put("leadDays", leadArr);
            normalized.put("hour", hour);
            normalized.put("minute", minute);

            getPrefs(context)
                .edit()
                .putString(EXAM_KEY_PREFIX + examId, normalized.toString())
                .apply();

            int scheduled = scheduleAlarmsForRecord(context, examId, examTitle, examDate, dateParts, route, leadDays, hour, minute);
            return okJson(scheduled);
        } catch (JSONException e) {
            Log.w(TAG, "Invalid reminder JSON payload", e);
            return errorJson("Invalid JSON payload");
        } catch (Exception e) {
            Log.e(TAG, "Failed scheduling exam reminders", e);
            return errorJson("Unable to schedule reminders");
        }
    }

    public static JSONObject cancelForExam(Context context, String examId) {
        if (context == null) {
            return errorJson("Context unavailable");
        }
        String cleanId = examId != null ? examId.trim() : "";
        if (cleanId.isEmpty()) {
            return errorJson("Missing examId");
        }
        try {
            SharedPreferences prefs = getPrefs(context);
            Set<Integer> leadDaysToCancel = new HashSet<>();
            for (int standardDay : STANDARD_LEAD_DAYS) {
                leadDaysToCancel.add(standardDay);
            }

            String existingJson = prefs.getString(EXAM_KEY_PREFIX + cleanId, null);
            if (existingJson != null) {
                try {
                    JSONObject saved = new JSONObject(existingJson);
                    leadDaysToCancel.addAll(parseLeadDays(saved.optJSONArray("leadDays")));
                } catch (JSONException ignored) {
                    // Continue cancelling standard milestones
                }
            }

            AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            for (int leadDay : leadDaysToCancel) {
                PendingIntent existingPi = buildAlarmPendingIntent(
                    context,
                    cleanId,
                    "",
                    "",
                    "",
                    leadDay,
                    PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE
                );
                if (existingPi != null) {
                    if (alarmManager != null) {
                        alarmManager.cancel(existingPi);
                    }
                    existingPi.cancel();
                }
            }

            prefs.edit().remove(EXAM_KEY_PREFIX + cleanId).apply();
            JSONObject result = new JSONObject();
            result.put("ok", true);
            return result;
        } catch (Exception e) {
            Log.e(TAG, "Failed cancelling exam reminders for " + cleanId, e);
            return errorJson("Unable to cancel reminders");
        }
    }

    public static void rescheduleAll(Context context) {
        if (context == null) {
            return;
        }
        ensureNotificationChannel(context);
        SharedPreferences prefs = getPrefs(context);
        Map<String, ?> all = prefs.getAll();
        if (all == null || all.isEmpty()) {
            return;
        }
        for (Map.Entry<String, ?> entry : all.entrySet()) {
            String key = entry.getKey();
            if (key == null || !key.startsWith(EXAM_KEY_PREFIX)) {
                continue;
            }
            Object rawVal = entry.getValue();
            if (!(rawVal instanceof String)) {
                continue;
            }
            try {
                JSONObject saved = new JSONObject((String) rawVal);
                String examId = saved.optString("examId", "").trim();
                String examTitle = saved.optString("examTitle", examId).trim();
                String examDate = saved.optString("examDate", "").trim();
                int[] dateParts = parseIsoDate(examDate);
                if (examId.isEmpty() || dateParts == null) {
                    continue;
                }
                String route = sanitizeRoute(saved.optString("route", ""), examId);
                List<Integer> leadDays = parseLeadDays(saved.optJSONArray("leadDays"));
                int hour = clampInt(saved.optInt("hour", 9), 0, 23);
                int minute = clampInt(saved.optInt("minute", 0), 0, 59);
                if (!leadDays.isEmpty()) {
                    scheduleAlarmsForRecord(context, examId, examTitle, examDate, dateParts, route, leadDays, hour, minute);
                }
            } catch (Exception e) {
                Log.w(TAG, "Skipping malformed saved reminder record for " + key, e);
            }
        }
    }

    public static void showReminderNotification(
        Context context,
        String examId,
        String examTitle,
        String examDate,
        String route,
        int leadDay
    ) {
        if (context == null || examId == null || examId.trim().isEmpty()) {
            return;
        }
        ensureNotificationChannel(context);
        if (!hasNotificationPermission(context)) {
            return;
        }

        String cleanExamId = examId.trim();
        String safeTitle = (examTitle != null && !examTitle.trim().isEmpty()) ? examTitle.trim() : cleanExamId;
        String safeDate = (examDate != null && !examDate.trim().isEmpty()) ? examDate.trim() : "";
        String safeRoute = sanitizeRoute(route, cleanExamId);
        int safeLeadDay = Math.max(0, leadDay);

        String notificationTitle;
        String notificationBody;
        if (safeLeadDay == 0) {
            notificationTitle = safeTitle + " is today";
            notificationBody = "All the best! Open Finna for a calm quick formula or key-facts check.";
        } else if (safeLeadDay == 1) {
            notificationTitle = "1 day to " + safeTitle;
            notificationBody = formatBodyWithDate(
                safeDate,
                "Keep revision light and review your saved mistakes."
            );
        } else if (safeLeadDay <= 7) {
            notificationTitle = safeLeadDay + " days to " + safeTitle;
            notificationBody = formatBodyWithDate(
                safeDate,
                "Focus on saved mistakes and timed revision drills."
            );
        } else if (safeLeadDay <= 14) {
            notificationTitle = safeLeadDay + " days to " + safeTitle;
            notificationBody = formatBodyWithDate(
                safeDate,
                "Revise high-weight topics and weak areas."
            );
        } else {
            notificationTitle = safeLeadDay + " days to " + safeTitle;
            notificationBody = formatBodyWithDate(
                safeDate,
                "Stay on pace with past papers and syllabus drills."
            );
        }

        Intent tapIntent = new Intent(context, MainActivity.class);
        tapIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        tapIntent.putExtra(EXTRA_FINNA_ROUTE, safeRoute);

        int notificationId = requestCodeFor(cleanExamId, safeLeadDay);
        PendingIntent contentIntent = PendingIntent.getActivity(
            context,
            notificationId,
            tapIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(notificationTitle)
            .setContentText(notificationBody)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(notificationBody))
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setAutoCancel(true)
            .setContentIntent(contentIntent);

        try {
            if (
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED
            ) {
                return;
            }
            NotificationManagerCompat.from(context).notify(notificationId, builder.build());
        } catch (SecurityException e) {
            Log.w(TAG, "Notification post skipped due to missing permission", e);
        }
    }

    private static int scheduleAlarmsForRecord(
        Context context,
        String examId,
        String examTitle,
        String examDate,
        int[] dateParts,
        String route,
        List<Integer> leadDays,
        int hour,
        int minute
    ) {
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) {
            return 0;
        }
        long now = System.currentTimeMillis();
        int scheduled = 0;

        for (int leadDay : leadDays) {
            Calendar cal = Calendar.getInstance();
            cal.clear();
            cal.set(dateParts[0], dateParts[1] - 1, dateParts[2], hour, minute, 0);
            cal.set(Calendar.MILLISECOND, 0);
            cal.add(Calendar.DAY_OF_YEAR, -leadDay);
            long triggerAtMillis = cal.getTimeInMillis();
            if (triggerAtMillis <= now) {
                continue;
            }

            PendingIntent pendingIntent = buildAlarmPendingIntent(
                context,
                examId,
                examTitle,
                examDate,
                route,
                leadDay,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            if (pendingIntent != null) {
                alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMillis, pendingIntent);
                scheduled++;
            }
        }

        return scheduled;
    }

    private static PendingIntent buildAlarmPendingIntent(
        Context context,
        String examId,
        String examTitle,
        String examDate,
        String route,
        int leadDay,
        int flags
    ) {
        Intent intent = new Intent(context, FinnaReminderReceiver.class);
        intent.setAction(ACTION_EXAM_REMINDER);
        intent.putExtra(EXTRA_EXAM_ID, examId);
        intent.putExtra(EXTRA_EXAM_TITLE, examTitle);
        intent.putExtra(EXTRA_EXAM_DATE, examDate);
        intent.putExtra(EXTRA_FINNA_ROUTE, route);
        intent.putExtra(EXTRA_LEAD_DAY, leadDay);
        return PendingIntent.getBroadcast(
            context,
            requestCodeFor(examId, leadDay),
            intent,
            flags
        );
    }

    private static SharedPreferences getPrefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    private static int[] parseIsoDate(String isoDate) {
        Matcher matcher = ISO_DATE_PATTERN.matcher(isoDate);
        if (!matcher.matches()) {
            return null;
        }
        try {
            int year = Integer.parseInt(matcher.group(1));
            int month = Integer.parseInt(matcher.group(2));
            int day = Integer.parseInt(matcher.group(3));
            if (year < 2020 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) {
                return null;
            }
            Calendar check = Calendar.getInstance();
            check.setLenient(false);
            check.clear();
            check.set(year, month - 1, day);
            check.getTimeInMillis();
            return new int[] { year, month, day };
        } catch (Exception e) {
            return null;
        }
    }

    private static List<Integer> parseLeadDays(JSONArray arr) {
        if (arr == null) {
            return Collections.emptyList();
        }
        Set<Integer> unique = new HashSet<>();
        for (int i = 0; i < arr.length(); i++) {
            int value = arr.optInt(i, -1);
            if (value >= 0 && value <= 365) {
                unique.add(value);
            }
        }
        List<Integer> sorted = new ArrayList<>(unique);
        Collections.sort(sorted, Collections.reverseOrder());
        return sorted;
    }

    private static int clampInt(int value, int min, int max) {
        return Math.max(min, Math.min(max, value));
    }

    private static String formatBodyWithDate(String examDate, String guidance) {
        if (examDate.isEmpty()) {
            return guidance;
        }
        return "Exam date: " + examDate + ". " + guidance;
    }

    private static JSONObject okJson(int scheduled) {
        JSONObject obj = new JSONObject();
        try {
            obj.put("ok", true);
            obj.put("scheduled", scheduled);
        } catch (JSONException ignored) {}
        return obj;
    }

    private static JSONObject errorJson(String message) {
        JSONObject obj = new JSONObject();
        try {
            obj.put("ok", false);
            obj.put("scheduled", 0);
            obj.put("error", message);
        } catch (JSONException ignored) {}
        return obj;
    }
}
