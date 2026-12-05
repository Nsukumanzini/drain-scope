// The prototype arm has a short reach and handles one lightweight object at a time.
export const armReach = 1.05;
export const cleanupDuration = 2.1;
export const armMount = [-.145, .32, .10];
export const cleanupLabels = {
  brush: { action: 'Brush grease', done: 'Grease brushed away' },
  gripper: { action: 'Pick up debris', done: 'Light debris collected' }
};

export const cleanupMethod = defect => defect?.cleanup ?? null;

export function cleanupStatus(defect, finding) {
  if (finding.cleanup) return cleanupLabels[finding.cleanup.method].done;
  if (!cleanupMethod(defect)) return 'Human intervention required';
  return cleanupLabels[defect.cleanup].action + ' with rover';
}
