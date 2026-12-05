const linkTimeoutMs = 650;
const tiltWarning = 61;
const tiltCutoff = 66;
const stableTilt = 60;
const stallSeconds = .55;

export function createRoverSafety(stop, record) {
  let link = 'online';
  let linkDeadline = 0;
  let stalled = false;
  let tilt = 'stable';
  let stallTime = 0;

  return {
    get link() { return link; },
    get stalled() { return stalled; },
    get tilt() { return tilt; },
    get driveLocked() { return link === 'lost' || tilt === 'cutoff'; },
    toggleLink(now) {
      if (link === 'online') {
        link = 'pending';
        linkDeadline = now + linkTimeoutMs;
      } else {
        if (link === 'lost') record('Connection restored', 'info');
        link = 'online';
        stop();
      }
    },
    updateLink(now) {
      if (link === 'pending' && now >= linkDeadline) {
        link = 'lost';
        stop();
        record('Connection lost · Drive stopped', 'danger');
      }
    },
    updateTilt(roll) {
      const degrees = Math.abs(roll * 180 / Math.PI);
      if (degrees >= tiltCutoff && tilt !== 'cutoff') {
        tilt = 'cutoff';
        stop();
        record('Tilt limit exceeded · Drive stopped', 'danger');
      } else if (degrees >= tiltWarning && tilt === 'stable') {
        tilt = 'warning';
        record('High tilt', 'warning');
      } else if (degrees <= stableTilt && tilt !== 'stable') {
        if (tilt === 'cutoff') record('Rover stable · Drive available', 'info');
        tilt = 'stable';
      }
    },
    updateStall(command, blocked, dt) {
      if (command < 0 && stalled) {
        stalled = false;
        record('Motor stall cleared by reversing', 'info');
      }
      stallTime = command > 0 && blocked ? stallTime + dt : 0;
      if (!stalled && stallTime >= stallSeconds) {
        stalled = true;
        stop();
        record('Motor stalled · Reverse to recover', 'danger');
      }
    },
    reset() {
      link = 'online';
      stalled = false;
      tilt = 'stable';
      stallTime = 0;
    }
  };
}
