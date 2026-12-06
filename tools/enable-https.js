'use strict';

// Включает HTTPS-режим в config.json (после создания сертификатов).

const fs = require('fs');
const path = require('path');

const configPath = path.join(__dirname, '..', 'config.json');
let config = {};
try {
  config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
} catch {}
config.https = true;
fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
console.log('  ✓ HTTPS включён в config.json');
