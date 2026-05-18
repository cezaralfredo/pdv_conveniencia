import { Client } from 'ssh2';

const conn = new Client();
conn.on('ready', () => {
  conn.exec('docker network ls', (err, stream) => {
    if (err) throw err;
    stream.on('close', () => conn.end())
    .on('data', (data) => console.log('STDOUT:\n' + data))
    .stderr.on('data', (data) => console.log('STDERR:\n' + data));
  });
}).connect({
  host: '217.216.89.245',
  port: 22,
  username: 'root',
  password: 'xLT0^44kvpwzihGb'
});
