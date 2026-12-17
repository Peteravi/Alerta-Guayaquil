window.API_URL =
  ["localhost", "127.0.0.1"].includes(location.hostname) &&
  location.port === "8080"
    ? location.protocol + "//" + location.hostname + ":3000"
    : location.origin;
