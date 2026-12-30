const config = {
  appId: "app.thelazyinn",
  appName: "The Lazy Inn",
  webDir: "dist",
  server: {
    androidScheme: "https",
  },
  plugins: {
    CapacitorSQLite: {
      androidIsEncryption: false,
      // The default is the folder that the Files app shows.
      iosIsEncryption: false,
      iosDatabaseLocation: "Library/CapacitorDatabase",
    },
    SystemBars: {
      insetsHandling: "css",
      initialViewportFitValueHint: "cover",
    },
  },
};

export default config;
