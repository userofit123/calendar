// The time this process itself has worked, in ms: how long something takes to work out, whatever else the computer is doing.
export const cpuTime = () => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };
