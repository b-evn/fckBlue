// Every tool and test that runs under Electron requires this first. They are
// background work: on a Mac they get no Dock icon, no place in ⌘-Tab, and
// never take the keyboard from whatever is in front.
const { app, BrowserWindow } = require('electron');

// The app focuses a window it is asked for again, and shows the ones meant to
// be seen. Here a window may appear, but it never comes to the front.
app.focus = () => {};
BrowserWindow.prototype.focus = function () {};
BrowserWindow.prototype.show = function () { this.showInactive(); };

if (process.platform === 'darwin') {
  // Before ready, so the icon never bounces in.
  app.setActivationPolicy('accessory');
  if (app.dock) {
    app.dock.hide();
    // The reader gives fckBlue a Dock icon while a document is open; not here.
    app.dock.show = () => Promise.resolve();
  }
}
