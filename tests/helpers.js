// Shared settings for Kitab's browser tests (see README.md).
const path = require('path');
module.exports = {
  // a checkout of mrboora04/kitab-sources (the store): next to this repo, or set KITAB_SOURCES
  SOURCES: process.env.KITAB_SOURCES || path.join(__dirname, '..', '..', 'kitab-sources'),
  // the app's web pages, served by run.sh
  APP: `http://localhost:${process.env.KITAB_PORT || 8773}/index.html`,
};
