import { Socket } from 'node:net';
import process from 'node:process';

// Preloaded into every program the test lane starts (`node --import parent-watch.ts ...`): the parent
// holds the other end of the pipe that is this program's fourth descriptor, and the system closes it
// when the parent ends, however it ends. A program that is still running then ends too, at once.
const parent = new Socket({ fd: 3, readable: true, writable: false });
parent.on('close', () => process.kill(process.pid, 'SIGKILL'));
parent.resume();
parent.unref();
