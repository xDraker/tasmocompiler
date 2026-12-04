const express = require('express');
const bodyParser = require('body-parser');
const path = require('path');
const _ = require('lodash');
const debug = require('debug')('server');
const pkg = require('../package.json');

const app = express();

const server = require('http').createServer(app);
const io = require('socket.io')(server);

const { isGitRepoAvailable, getRepoTags, cloneRepo, pullRepo } = require('./git/git');
const { compileCode } = require('./compile/compile');
const { tasmotaRepo, userPlatformioOverrideIni, userConfigOvewrite, tasmotaMinimalBinary } = require('./config/config');

const staticPath = path.join(__dirname, '../build');
// Single build workspace: retain a bounded log and final result across reconnects.
let build = null;
const MAX_LOG = 512 * 1024;
const snapshot = () => build && ({ id: build.id, running: build.running, log: build.log, result: build.result });
io.on('connection', (socket) => {
  socket.on('compile:subscribe', (id) => {
    if (build && build.id === id) {
      socket.join(id);
      socket.emit('compile:state', snapshot());
    }
  });
});

app.use(bodyParser.json());
// handle bodyParser error
app.use((err, req, res, next) => {
  if (err) {
    res.status(400).send({ ok: false, message: 'Wrong JSON data passed.' });
  }
  next();
});
app.use(express.static(staticPath));

app.get('/api/v1/tcversion', (req, res) => {
  res.send({ ok: true, version: pkg.version });
});

app.get('/api/v1/repoavailability', (req, res) => {
  isGitRepoAvailable()
    .then((result) => {
      // res.set('Access-Control-Allow-Origin', '*').send({ result });
      res.send({ ok: true, result });
    })
    .catch((e) => {
      res.status(500).send({ ok: false, result: false, message: e.message });
    });
});

app.get('/api/v1/repotags', (req, res) => {
  getRepoTags()
    .then((tags) => {
      res.send({ ok: true, tags });
    })
    .catch((e) => {
      res.status(500).send({ ok: false, tags: [], message: e.message });
    });
});

app.get('/api/v1/clonerepo', (req, res) => {
  cloneRepo()
    .then((tags) => {
      res.send({ ok: true, tags });
    })
    .catch((e) => {
      res.status(500).send({ ok: false, tags: [], message: e.message });
    });
});

app.get('/api/v1/pullrepo', (req, res) => {
  pullRepo()
    .then((tags) => {
      res.send({ ok: true, tags });
    })
    .catch((e) => {
      res.status(500).send({ ok: false, tags: [], message: e.message });
    });
});

// Temporary diagnostic endpoint: tests a plain JSON POST without starting a firmware build.
app.post('/api/v1/diagnostic-post', (req, res) => {
  const cfRay = req.get('cf-ray') || null;
  debug(`Diagnostic POST received. CF-Ray: ${cfRay || 'not present'}`);
  res.status(200).send({
    ok: true,
    test: 'diagnostic-post',
    method: req.method,
    contentType: req.get('content-type') || null,
    cfRay,
    bodyReceived: req.body,
  });
});

app.post('/api/v1/compile', (req, res) => {
  const requiredKeys = ['version', 'features', 'network'];
  if (_.isEmpty(req.body) || !requiredKeys.every((e) => e in req.body)) {
    res.status(400).send({ ok: false, message: 'Wrong JSON data passed.' });
  } else {
    const id = req.body.buildId;
    if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id)) {
      return res.status(400).send({ ok: false, message: 'Invalid build ID.' });
    }
    if (build && build.id === id) return res.send({ ok: true });
    if (build && build.running) return res.status(409).send({ ok: false, message: 'A compilation is already running.' });
    build = { id, running: true, log: '', result: null };
    const current = build;
    const emitter = {
      emit(event, value) {
        if (event === 'message') current.log = (current.log + String(value)).slice(-MAX_LOG);
        if (event === 'finished') {
          current.running = false;
          current.result = { ok: value.ok === true };
        }
        io.to(id).emit('compile:state', snapshot());
      },
    };
    debug('Compilation accepted');
    res.send({ ok: true });
    compileCode(emitter, req.body).catch((error) => {
      emitter.emit('message', error.message);
      emitter.emit('finished', { ok: false });
    });
  }
});

app.get('/download/:fileName', (req, res) => {
  if (req.params.fileName === 'platformio_override.ini') {
    res.download(userPlatformioOverrideIni);
    return;
  }

  if (req.params.fileName === 'user_config_override.h') {
    res.download(userConfigOvewrite);
    return;
  }

  if (req.params.fileName === tasmotaMinimalBinary.split('/').pop()) {
    res.download(tasmotaMinimalBinary);
    return;
  }

  const firmwareFile = path.resolve(tasmotaRepo, `build_output/firmware/${req.params.fileName}`);
  res.download(firmwareFile);
});

module.exports = { server };
