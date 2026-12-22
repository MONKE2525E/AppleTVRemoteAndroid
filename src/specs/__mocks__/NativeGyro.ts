export default {
  start: jest.fn(),
  stop: jest.fn(),
  begin: jest.fn(),
  discard: jest.fn(),
  save: jest.fn(async () => 100),
  remove: jest.fn(),
  listTakes: jest.fn(async () => [] as string[]),
};
