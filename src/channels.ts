// Human-readable explanations for MaxxECU log channels, keyed by lower-case channel name
// (the label without its "[id]" suffix). Shown as tooltips in the viewer.

export interface ChannelInfo {
  title: string; // expanded name
  desc: string;
  unit?: string;
  group: 'Engine' | 'Fuel' | 'Ignition' | 'Sensors' | 'Trigger' | 'System';
}

const INFO: Record<string, ChannelInfo> = {
  rpm: {
    title: 'Engine speed',
    desc: 'Crankshaft revolutions per minute. The main X axis of almost every fuel and ignition table.',
    unit: 'rpm',
    group: 'Engine',
  },
  map: {
    title: 'Manifold Absolute Pressure',
    desc: 'Pressure in the intake manifold, measured against a vacuum. ~100 kPa = atmosphere (engine off or wide-open throttle on a non-turbo engine), ~30–45 kPa = idle vacuum, above 100 kPa = boost. Used as engine load for speed-density fuelling.',
    unit: 'kPa',
    group: 'Engine',
  },
  'throttle position': {
    title: 'Throttle Position Sensor (TPS)',
    desc: 'How far the throttle is open, 0% = closed, 100% = wide open.',
    unit: '%',
    group: 'Engine',
  },
  'tps rate': {
    title: 'Throttle rate of change',
    desc: 'How fast the throttle is moving. Positive = opening, negative = closing. Big positive spikes trigger acceleration enrichment.',
    unit: '%/s',
    group: 'Engine',
  },
  'engine runtime': {
    title: 'Engine runtime',
    desc: 'Time since the engine started. Resets to 0 when the engine stops. After-start enrichment is based on it.',
    unit: 's',
    group: 'Engine',
  },
  'coolant temp': {
    title: 'Coolant temperature (CLT)',
    desc: 'Engine coolant temperature. Drives warm-up fuel enrichment, idle speed targets, cooling-fan control and ignition corrections.',
    unit: '°C',
    group: 'Sensors',
  },
  'intake air temp': {
    title: 'Intake Air Temperature (IAT)',
    desc: 'Temperature of the air entering the engine. Colder air is denser and needs more fuel; hot air raises knock risk.',
    unit: '°C',
    group: 'Sensors',
  },
  'battery voltage': {
    title: 'Battery / supply voltage',
    desc: 'Voltage supplied to the ECU. ~12.4 V with the engine off, ~13.5–14.5 V when the alternator is charging. Injector opening time depends on it, so a low or noisy voltage affects fuelling.',
    unit: 'V',
    group: 'System',
  },
  afr: {
    title: 'Air-Fuel Ratio (measured)',
    desc: 'Air-fuel ratio read from the wideband O₂ sensor. 14.7 is stoichiometric for petrol; lower is richer. A value stuck near 0 means no wideband sensor is connected or set up.',
    unit: 'AFR',
    group: 'Fuel',
  },
  'lambda target': {
    title: 'Lambda target',
    desc: 'Air-fuel mixture the ECU is aiming for, as lambda (1.00 = stoichiometric, <1 rich, >1 lean). Comes from the lambda/AFR target table.',
    unit: 'λ',
    group: 'Fuel',
  },
  'lambda target error': {
    title: 'Lambda target error',
    desc: 'Measured lambda minus target lambda. Near 0 means the fuelling hits the target; negative = richer than target. Only meaningful with a working wideband sensor: without one it reads about −target.',
    unit: 'λ',
    group: 'Fuel',
  },
  'total fueling target error': {
    title: 'Total fuelling target error',
    desc: 'How far the actual mixture is from the target, as a percentage of fuel. −100% usually means there is no valid lambda reading.',
    unit: '%',
    group: 'Fuel',
  },
  've table 1': {
    title: 'Volumetric Efficiency (VE) table 1',
    desc: 'Raw value read from VE table 1 at the current RPM and load: how well the cylinders fill with air compared with the theoretical maximum. This is the main thing you tune for fuelling.',
    unit: '%',
    group: 'Fuel',
  },
  'adjusted ve 1': {
    title: 'Adjusted VE 1',
    desc: 'The VE table 1 value after any adjustments (blending, closed-loop learning etc.) — what the fuel calculation actually used.',
    unit: '%',
    group: 'Fuel',
  },
  'acc enrichment': {
    title: 'Acceleration enrichment',
    desc: 'Extra fuel added while the throttle opens quickly, to cover fuel that sticks to the port walls and prevent a lean stumble. Negative = fuel taken away when the throttle snaps shut.',
    unit: '%',
    group: 'Fuel',
  },
  'clt trim': {
    title: 'Coolant temperature fuel trim',
    desc: 'Fuel correction based on coolant temperature, mainly warm-up enrichment for a cold engine. 0% when fully warm.',
    unit: '%',
    group: 'Fuel',
  },
  'iat trim': {
    title: 'Intake air temperature fuel trim',
    desc: 'Fuel correction based on intake air temperature, compensating for air density beyond the basic calculation.',
    unit: '%',
    group: 'Fuel',
  },
  'ignition angle': {
    title: 'Ignition advance',
    desc: 'When the spark fires, in crank degrees before top dead centre (BTDC). Includes all corrections. More advance = more power, up to the point where knock starts.',
    unit: '°',
    group: 'Ignition',
  },
  'total ignition correction': {
    title: 'Total ignition correction',
    desc: 'Sum of all corrections applied to the base ignition table (coolant, intake air, acceleration, knock, idle…). Negative = timing retarded.',
    unit: '°',
    group: 'Ignition',
  },
  'acceleration correction': {
    title: 'Acceleration ignition correction',
    desc: 'Timing change during fast throttle opening, usually a short retard to reduce knock and smooth the transient.',
    unit: '°',
    group: 'Ignition',
  },
  'clt correction': {
    title: 'Coolant temperature ignition correction',
    desc: 'Timing adjustment based on coolant temperature, e.g. extra advance when cold or retard when hot.',
    unit: '°',
    group: 'Ignition',
  },
  'iat correction': {
    title: 'Intake air temperature ignition correction',
    desc: 'Timing adjustment based on intake air temperature. Usually retards timing with hot intake air to avoid knock.',
    unit: '°',
    group: 'Ignition',
  },
  'in sync': {
    title: 'Trigger sync',
    desc: '1 = the ECU knows the exact crank (and cam) position and can fire injectors and coils. 0 = not synchronised (engine stopped or trigger problem).',
    group: 'Trigger',
  },
  'last sync error': {
    title: 'Last sync error',
    desc: 'Code of the most recent reason sync was lost. A value that appears while the engine is running points to a trigger-wheel or wiring problem. Values present only after the engine stops are normal.',
    group: 'Trigger',
  },
  'trig arm voltage': {
    title: 'Trigger arming voltage',
    desc: 'Threshold the crank-trigger signal must exceed before a tooth is accepted. Filters out noise on VR (magnetic) sensors; it adapts with engine speed.',
    unit: 'V',
    group: 'Trigger',
  },
  'trig voltage max': {
    title: 'Trigger voltage max',
    desc: 'Peak positive voltage of the crank-trigger signal. With a VR sensor it rises with RPM; compare it with the arming voltage to check signal margin.',
    unit: 'V',
    group: 'Trigger',
  },
  'trig voltage min': {
    title: 'Trigger voltage min',
    desc: 'Peak negative voltage of the crank-trigger signal (VR sensors swing both ways).',
    unit: 'V',
    group: 'Trigger',
  },
  'trigger duty': {
    title: 'Trigger signal duty',
    desc: 'Duty cycle of the crank-trigger input, a diagnostic for checking the signal shape and the trigger edge setting.',
    unit: '%',
    group: 'Trigger',
  },
  'home duty': {
    title: 'Home (cam) signal duty',
    desc: 'Duty cycle of the home/cam-sync input. 0 means no cam signal is seen; that is fine if the setup doesn\'t use one.',
    unit: '%',
    group: 'Trigger',
  },
  'log timestamp': {
    title: 'Log timestamp',
    desc: 'Time between this sample and the previous one. ~20 ms at 50 Hz logging. The viewer builds its time axis from it.',
    unit: 'ms',
    group: 'System',
  },
};

export function channelInfo(name: string): ChannelInfo | undefined {
  return INFO[name.toLowerCase()];
}
