// Example of a trusted, operator-installed plugin. Delegates to the fixture provider.
// Replace the three read-only methods to connect a different backend.
exports.register = (registry) => {
  registry.register('sample', () => {
    const mock = registry.create({ enabled: true, provider: 'mock' });
    return {
      name: 'sample',
      version: '1.0',
      capabilities: () => ['locate', 'extract', 'assert'],
      locate: (request) => mock.locate(request),
      extract: (request) => mock.extract(request),
      assert: (request) => mock.assert(request),
    };
  });
};
