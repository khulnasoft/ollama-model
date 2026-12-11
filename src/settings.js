const defaults = {
  pollIntervalMs: 5000,
  defaultThink: 'default',
  showAllEndpoints: false,
};

let settings = { ...defaults };

export const getSettings = () => ({ ...settings });

export const updateSettings = (patch = {}) => {
  for (const key of Object.keys(defaults)) {
    if (patch[key] !== undefined) settings[key] = patch[key];
  }
  return getSettings();
};
