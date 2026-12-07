const idle = Object.freeze({ gas: 0, brake: 0, reverse: 0, steer: 0, lookX: 0, lookY: 0,
  toggleAutopilot: false, centerCamera: false });

function axis(value = 0) {
  const deadZone = 0.18;
  return Math.sign(value) * Math.max(0, (Math.abs(value) - deadZone) / (1 - deadZone));
}

export function createGamepadReader(navigator) {
  let lastPad = null;
  let lastAutopilot = false;
  let lastCenter = false;

  return function readGamepad() {
    let pads;
    try {
      pads = navigator.getGamepads?.();
    } catch (error) {
      if (error.name !== 'SecurityError') throw error;
      return idle;
    }
    const pad = pads && Array.from(pads).find((device) => device?.connected && device.mapping === 'standard');
    if (!pad) {
      lastPad = null;
      return idle;
    }
    const pressed = (index) => pad.buttons[index]?.pressed === true;
    const trigger = (index) => {
      const value = pad.buttons[index]?.value ?? 0;
      return value >= 0.06 ? value : 0;
    };
    const autopilot = pressed(0);
    const center = pressed(11);
    const samePad = pad.index === lastPad;
    const controls = {
      gas: trigger(7),
      brake: trigger(6),
      reverse: Number(pressed(2)),
      steer: Number(pressed(15)) - Number(pressed(14)) || axis(pad.axes[0]),
      lookX: axis(pad.axes[2]),
      lookY: axis(pad.axes[3]),
      toggleAutopilot: autopilot && !(samePad && lastAutopilot),
      centerCamera: center && !(samePad && lastCenter),
    };
    lastPad = pad.index;
    lastAutopilot = autopilot;
    lastCenter = center;
    return controls;
  };
}
