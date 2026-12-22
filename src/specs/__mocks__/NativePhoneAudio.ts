export default {
  start: jest.fn(async () => true),
  stop: jest.fn(),
  setVolume: jest.fn(),
  setSpeakerVolume: jest.fn(),
  retry: jest.fn(),
  setOnPhone: jest.fn(),
  getState: jest.fn(async () => ({ state: null })),
  addListener: jest.fn(),
  removeListeners: jest.fn(),
};
