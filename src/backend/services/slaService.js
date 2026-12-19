import Complaint from '../models/Complaint.js';
import Department from '../models/Department.js';
import Escalation from '../models/Escalation.js';
import ComplaintHistory from '../models/ComplaintHistory.js';
import { DEFAULT_SLA_HOURS } from '../config/constants.js';
import { env } from '../config/env.js';
import { notifyComplaintCitizens, sendSmsNotification } from './notificationService.js';

const ESCALATION_LEVELS = {
  1: 'Department',
  2: 'Admin',
  3: 'Commissioner',
};

export async function calculateSlaDeadline({ departmentName, priority = 'medium', baseDate = new Date() }) {
  const safePriority = ['high', 'medium', 'low'].includes(priority) ? priority : 'medium';
  let slaHours = DEFAULT_SLA_HOURS[safePriority];

  if (departmentName) {
    const dept = await Department.findOne({ name: departmentName }).select('defaultSlaHours').lean();
    if (dept?.defaultSlaHours?.[safePriority]) {
      slaHours = dept.defaultSlaHours[safePriority];
    }
  }

  const slaDeadline = new Date(new Date(baseDate).getTime() + slaHours * 3600 * 1000);
  return { slaHours, slaDeadline };
}

export function determineEscalationLevel(overdueHours) {
  if (overdueHours > 72) return 3; // Commissioner
  if (overdueHours > 24) return 2; // Admin
  return 1; // Department
}

let _sweepInProgress = false;

/**
 * Scans unresolved, non-duplicate complaints past slaDeadline and escalates them idempotently.
 * Prevents overlapping executions via an in-process lock.
 */
export async function runEscalationSweep(now = new Date(), options = {}) {
  if (_sweepInProgress) {
    return {
      skipped: true,
      reason: 'Escalation sweep already in progress',
      checkedAt: now,
      overdueCount: 0,
      escalatedCount: 0,
      escalated: [],
    };
  }

  _sweepInProgress = true;
  try {
    const overdueComplaints = await Complaint.find({
      isDuplicate: false,
      status: { $nin: ['Resolved', 'Rejected'] },
      slaDeadline: { $ne: null, $lt: now },
    });

    const escalatedList = [];

    for (const complaint of overdueComplaints) {
      const overdueMs = now.getTime() - new Date(complaint.slaDeadline).getTime();
      const overdueHours = Math.max(1, Math.round(overdueMs / (1000 * 3600)));
      const targetLevel = determineEscalationLevel(overdueHours);

      if (targetLevel <= (complaint.escalationLevel || 0)) {
        continue;
      }

      const levelLabel = ESCALATION_LEVELS[targetLevel];
      const reason = `SLA breached by ${overdueHours}h (deadline: ${new Date(
        complaint.slaDeadline
      ).toISOString()})`;

      // Idempotent insert: unique index on (complaintId, level) prevents duplicates
      try {
        const dept = await Department.findOne({ name: complaint.department }).lean();
        const targetPhone =
          targetLevel === 1
            ? dept?.escalationContactPhone || complaint.officerPhone || ''
            : targetLevel === 2
            ? env.adminEscalationPhone
            : env.commissionerEscalationPhone;

        await Escalation.create({
          complaintId: complaint.id,
          department: complaint.department,
          level: targetLevel,
          levelLabel,
          reason,
          overdueHours,
          escalatedTo: targetPhone || levelLabel,
          escalatedAt: now,
        });

        complaint.escalated = true;
        complaint.escalationLevel = targetLevel;
        complaint.escalatedAt = now;
        if (targetLevel >= 2 && complaint.priority !== 'high') {
          complaint.priority = 'high';
        }
        complaint.updates.push({
          status: complaint.status,
          time: now,
          note: `Escalated to Level ${targetLevel} (${levelLabel}): ${reason}`,
          active: true,
        });
        await complaint.save();

        await ComplaintHistory.create({
          complaintId: complaint.id,
          action: 'escalated',
          previousStatus: complaint.status,
          newStatus: complaint.status,
          actorType: 'system',
          actorName: 'SLA Escalation Monitor',
          note: `Escalated to Level ${targetLevel} (${levelLabel}). ${reason}`,
          metadata: { level: targetLevel, levelLabel, overdueHours },
          timestamp: now,
        });

        if (targetPhone) {
          await sendSmsNotification(
            {
              complaintId: complaint.id,
              recipientPhone: targetPhone,
              recipientRole: levelLabel.toLowerCase(),
              event: 'escalated',
              dedupeKey: `esc:${complaint.id}:L${targetLevel}`,
              message: `UrbanSync Escalation [L${targetLevel} - ${levelLabel}]: Complaint ${complaint.id} (${complaint.department}) is overdue by ${overdueHours}h.`,
            },
            options
          );
        }

        await notifyComplaintCitizens(
          complaint,
          {
            event: 'escalated',
            dedupePrefix: `esc-citizen:${complaint.id}:L${targetLevel}`,
            message: `UrbanSync Update: Your complaint "${complaint.title}" (${complaint.id}) has been escalated to ${levelLabel} for faster resolution.`,
          },
          options
        );

        escalatedList.push({
          complaintId: complaint.id,
          level: targetLevel,
          levelLabel,
          overdueHours,
        });
      } catch (err) {
        // Ignore duplicate key errors (E11000) if another worker/restart already recorded this level
        if (err?.code !== 11000) {
          console.error(`Escalation error for ${complaint.id}:`, err.message);
        }
      }
    }

    return {
      skipped: false,
      checkedAt: now,
      overdueCount: overdueComplaints.length,
      escalatedCount: escalatedList.length,
      escalated: escalatedList,
    };
  } finally {
    _sweepInProgress = false;
  }
}

/**
 * Starts the SLA escalation scheduler: runs an initial sweep immediately on startup,
 * then repeats on intervalMs (default 15 minutes), catching errors without crashing.
 */
export function startSlaScheduler({
  intervalMs = env.escalationIntervalMs,
  sweepFn = runEscalationSweep,
  onError = (err) => console.error('SLA sweep error:', err.message),
} = {}) {
  const safeRun = async () => {
    try {
      return await sweepFn();
    } catch (err) {
      onError(err);
      return null;
    }
  };

  const initialSweepPromise = safeRun();
  const timer = setInterval(safeRun, intervalMs);
  if (timer.unref) timer.unref();

  return {
    timer,
    initialSweepPromise,
    stop: () => clearInterval(timer),
  };
}
