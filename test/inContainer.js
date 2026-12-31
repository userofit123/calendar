// Import this first: the server's code then takes itself to be in a container (server/services.js looks once, when it
// loads), so what a test expects doesn't depend on the computer it runs on or on how it was started.
process.env.CALENDAR_IN_CONTAINER = "1";
