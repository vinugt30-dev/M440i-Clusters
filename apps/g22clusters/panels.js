'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// Unpack only the requested theme. Use the same validation as the USB reader.
const fs = require('fs');
const path = require('path');
const index = require('./themes_index');
const readPackage = require('./usb_themes').readPackage;
const stock = { appVersion: '0.2.38', shaders: require('./shaders'), fonts: index.fonts };

function read(entry) {
  if (index.themes.indexOf(entry) < 0 || !/^panel_[a-z0-9_]+[.]wad$/.test(entry.bundle))
    throw new Error('Unknown bundled panel');
  const data = fs.readFileSync(path.join(__dirname, entry.bundle));
  const pack = readPackage(data, stock);
  if (pack.theme.id !== entry.id || pack.theme.name !== entry.name)
    throw new Error('Panel and menu do not match');
  return pack;
}
module.exports = { read, parserVersion: stock.appVersion };
