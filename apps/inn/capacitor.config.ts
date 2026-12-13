const config = {
  appId: "app.thelazyinn",
  appName: "The LazyInn",
  webDir: "dist",
  server: {
    androidScheme: "https",
  },
  plugins: {
    CapacitorSQLite: { androidIsEncryption: false },
  },
};

export default config;
