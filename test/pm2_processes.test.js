const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { createPM2Processes } = require('../pm2_processes');

let calls;
let failOn;
let pm2;
const silent = { log: () => { } };

const fake = (name) => (...args) => {
  const cb = args.pop();
  calls.push([name, ...args]);
  if (failOn === name) cb(new Error(`${name} failed`));
  else cb(null, `${name} ok`);
};

beforeEach(() => {
  calls = [];
  failOn = undefined;
  pm2 = {
    connect: fake('connect'),
    start: fake('start'),
    restart: fake('restart'),
    stop: fake('stop'),
    delete: fake('delete'),
    reset: fake('reset'),
  };
});

const svc = (name) => ({ name, script: `${name}.js` });

describe('basic wrappers', () => {
  test('start passes cwd merged into the app config', async () => {
    await createPM2Processes(pm2, silent).start(svc('a'), '/srv');

    assert.deepEqual(calls, [['start', { cwd: '/srv', name: 'a', script: 'a.js' }]]);
  });

  test('restart passes updateEnv', async () => {
    await createPM2Processes(pm2, silent).restart('a');

    assert.deepEqual(calls, [['restart', 'a', { updateEnv: true }]]);
  });

  test('reset passes the process name', async () => {
    await createPM2Processes(pm2, silent).reset('a');

    assert.deepEqual(calls, [['reset', 'a']]);
  });

  test('rejects when pm2 returns an error', async () => {
    failOn = 'connect';

    await assert.rejects(createPM2Processes(pm2, silent).connect(), /connect failed/);
  });
});

describe('managePM2Processes', () => {
  test('stops, then restarts, then starts', async () => {
    await createPM2Processes(pm2, silent)
      .managePM2Processes([svc('r')], [svc('s')], [svc('n')], '/srv');

    assert.deepEqual(calls.map(([name, arg]) => [name, arg.name ?? arg]), [
      ['stop', 's'],
      ['restart', 'r'],
      ['reset', 'r'],
      ['start', 'n'],
    ]);
  });

  test('should reset the restart counter of each service right after its restart', async () => {
    await createPM2Processes(pm2, silent).managePM2Processes([svc('a'), svc('b')], [], []);

    assert.deepEqual(calls.map(([name, arg]) => [name, arg]), [
      ['restart', 'a'],
      ['reset', 'a'],
      ['restart', 'b'],
      ['reset', 'b'],
    ]);
  });

  test('should log a reset failure and go on with the next services', async () => {
    failOn = 'reset';
    const logs = [];

    await createPM2Processes(pm2, { log: (...args) => logs.push(args) })
      .managePM2Processes([svc('a'), svc('b')], [], [svc('n')]);

    assert.deepEqual(calls.map(([name, arg]) => [name, arg.name ?? arg]), [
      ['restart', 'a'],
      ['reset', 'a'],
      ['restart', 'b'],
      ['reset', 'b'],
      ['start', 'n'],
    ]);
    assert.equal(logs.length, 2);
    assert.match(logs[0][2].message, /reset failed/);
  });

  test('should not reset the counter when the restart fails', async () => {
    failOn = 'restart';

    await assert.rejects(
      createPM2Processes(pm2, silent).managePM2Processes([svc('a')], [], []),
      /restart failed/,
    );
    assert.deepEqual(calls.map(([name]) => name), ['restart']);
  });

  test('propagates errors', async () => {
    failOn = 'stop';

    await assert.rejects(
      createPM2Processes(pm2, silent).managePM2Processes([], [svc('s')], []),
      /stop failed/,
    );
  });
});

describe('removeAndStartServices', () => {
  test('stops, kills + starts changed services, then starts new ones', async () => {
    await createPM2Processes(pm2, silent)
      .removeAndStartServices([svc('r')], [svc('s')], [svc('n')], '/srv');

    assert.deepEqual(calls.map(([name, arg]) => [name, arg.name ?? arg]), [
      ['stop', 's'],
      ['delete', 'r'],
      ['start', 'r'],
      ['start', 'n'],
    ]);
  });

  test('ignores stop and delete errors but not start errors', async () => {
    failOn = 'stop';
    await createPM2Processes(pm2, silent).removeAndStartServices([], [svc('s')], []);

    failOn = 'start';
    await assert.rejects(
      createPM2Processes(pm2, silent).removeAndStartServices([], [], [svc('n')]),
      /start failed/,
    );
  });
});
