export default {
  checkForUpdate: jest.fn(async () => ({ available: false, installedVersion: '1.1.0' })),
  getCachedUpdate: jest.fn(async () => ({ available: false, installedVersion: '1.1.0' })),
  getUpdateNotificationsEnabled: jest.fn(async () => true),
  setUpdateNotificationsEnabled: jest.fn(),
  installUpdate: jest.fn(async () => {}),
  openReleases: jest.fn(),
};
