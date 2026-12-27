const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');
const { withNativeWind } = require('nativewind/metro');

const config = getDefaultConfig(__dirname);
const webDir = path.resolve(__dirname, '../web');

config.watchFolders = [...(config.watchFolders || []), webDir];
config.resolver.nodeModulesPaths = [
  path.resolve(__dirname, 'node_modules'),
  ...(config.resolver.nodeModulesPaths || []),
];

module.exports = withNativeWind(config, { input: './global.css' });
