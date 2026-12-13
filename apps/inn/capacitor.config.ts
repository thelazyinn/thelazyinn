const config = {
  appId: "app.thelazyinn",
  appName: "THE LAZY INN",
  webDir: "dist",
  server: {
    androidScheme: "https",
  },
  plugins: {
    CapacitorSQLite: { androidIsEncryption: false },
  },
};

export default config;
