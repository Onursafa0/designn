const { app, BrowserWindow, Menu } = require('electron');
const path = require('path');

// electron-is-dev yerine kendi kontrolümüzü yapalım
const isDev = process.env.NODE_ENV === 'development' || process.env.ELECTRON_IS_DEV === '1';

let mainWindow;

function createWindow() {
  // Ana pencereyi oluştur
  // Icon path: portable exe için resources/app/public/icon.ico
  const iconPath = isDev 
    ? path.join(__dirname, 'public', 'icon.ico')
    : path.join(app.getAppPath(), 'public', 'icon.ico');

  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      enableRemoteModule: false,
      webSecurity: true
    },
    icon: iconPath,
    show: false, // Pencere hazır olana kadar gizle
    titleBarStyle: 'default'
  });

  // Tüm DPI/ölçeklerde tarayıcı ile aynı görünüm için zoom'u sabitle
  mainWindow.webContents.setZoomFactor(1);

  // Pencereyi maximize et
  mainWindow.maximize();

  // Pencere hazır olduğunda göster
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  // Uygulama URL'sini belirle
  // Electron-builder portable: dosyalar resources/app.asar içinde
  // app.getAppPath() otomatik olarak doğru path'i döndürür
  const startUrl = isDev 
    ? 'http://localhost:4200' 
    : `file://${path.join(app.getAppPath(), 'dist', 'roket-simulasyonu', 'browser', 'index.html')}`;

  mainWindow.loadURL(startUrl);

  // Geliştirme modunda DevTools'u aç
  if (isDev) {
    mainWindow.webContents.openDevTools();
  }

  // Pencere kapatıldığında
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Menüyü kaldır
  Menu.setApplicationMenu(null);
}


// Uygulama hazır olduğunda
app.whenReady().then(createWindow);

// Tüm pencereler kapatıldığında (macOS hariç)
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// Uygulama aktif olduğunda (macOS)
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

// Güvenlik: Yeni pencere açılmasını engelle
app.on('web-contents-created', (event, contents) => {
  contents.on('new-window', (event, navigationUrl) => {
    event.preventDefault();
  });
});
