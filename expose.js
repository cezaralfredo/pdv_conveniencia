import { Client } from 'ssh2';

const conn = new Client();
conn.on('ready', () => {
  conn.exec('docker service update --publish-add published=5432,target=5432 projetos_db-bebidas', (err, stream) => {
    if (err) throw err;
    stream.on('data', d => console.log('OUT:', d.toString()))
          .on('end', () => { console.log('DONE'); conn.end(); })
          .stderr.on('data', d => console.log('ERR:', d.toString()));
  });
}).on('error', console.error).connect({
  host: '217.216.89.245',
  port: 22,
  username: 'root',
  password: 'xLT0^44kvpwzihGb'
});
