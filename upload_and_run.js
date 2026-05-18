import { Client } from 'ssh2';
import fs from 'fs';

const conn = new Client();
conn.on('ready', () => {
  console.log('Conectado com sucesso via SSH!');
  conn.sftp((err, sftp) => {
    if (err) throw err;
    conn.exec('mkdir -p /root/importer/prisma', (err, stream) => {
      let isDone = false;
      const doUpload = async () => {
        if(isDone) return;
        isDone = true;
        try {
          const files = [
            { remote: '/root/importer/products.json', local: 'products.json' },
            { remote: '/root/importer/importar_dados.js', local: 'importar_dados.js' },
            { remote: '/root/importer/prisma/schema.prisma', local: 'prisma/schema.prisma' },
            { remote: '/root/importer/.env', local: '.env' },
            { remote: '/root/importer/package.json', local: 'package.json' }
          ];
          for (let f of files) {
            const data = fs.readFileSync(f.local);
            await new Promise((resolve, reject) => {
              sftp.writeFile(f.remote, data, e => e ? reject(e) : resolve());
            });
            console.log(`✅ Upload de ${f.local} completado.`);
          }
          console.log('\nTodos os arquivos na Contabo! Iniciando processamento do banco...');
          
          const dockerCmd = `docker run --rm --network easypanel-projetos -v /root/importer:/app -w /app node:20 bash -c "npm install typescript @types/node --save-dev && npm install prisma@5 @prisma/client@5 && npx prisma generate && npx prisma db push --accept-data-loss && node importar_dados.js"`;
          conn.exec(dockerCmd, (err, s) => {
            if (err) throw err;
            s.on('close', (code) => {
              console.log('\n\n🚀 Processo totalmente concluído! (Código: ' + code + ')');
              conn.end();
            }).on('data', d => process.stdout.write(d.toString()))
              .stderr.on('data', d => process.stderr.write(d.toString()));
          });
        } catch(e) {
          console.error(e);
          conn.end();
        }
      };
      
      stream.on('close', doUpload);
      stream.on('exit', doUpload);
      stream.on('end', doUpload);
    });
  });
}).on('error', console.error).connect({
  host: '217.216.89.245',
  port: 22,
  username: 'root',
  password: 'xLT0^44kvpwzihGb'
});
