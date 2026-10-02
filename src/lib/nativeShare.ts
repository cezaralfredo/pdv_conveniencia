// Compartilhar arquivo no app Android (Capacitor). Dentro do WebView do app
// não existe navigator.share, a cópia de imagem pra área de transferência
// não funciona e o <a download> não baixa nada — o "Copiar imagem" ficava
// sem efeito. Aqui o arquivo é gravado no cache do app (Filesystem) e
// aberto no menu de compartilhar do Android (Share), de onde vai pro WhatsApp.
//
// Só funciona em APK que já tem os plugins (versão 1.0.4+). APK antigo:
// canShareNatively() devolve false e a tela mostra o aviso pra atualizar.
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

export const isNativeApp = () => Capacitor.isNativePlatform();

export const canShareNatively = () =>
  Capacitor.isNativePlatform()
  && Capacitor.isPluginAvailable('Share')
  && Capacitor.isPluginAvailable('Filesystem');

const blobToBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** Abre o menu de compartilhar do Android com o arquivo. true = abriu (ou o usuário cancelou). */
export const shareFileNatively = async (blob: Blob, fileName: string, title: string): Promise<boolean> => {
  if (!canShareNatively()) return false;
  const data = await blobToBase64(blob);
  const { uri } = await Filesystem.writeFile({ path: fileName, data, directory: Directory.Cache });
  try {
    await Share.share({ title, files: [uri], dialogTitle: title });
  } catch (err: any) {
    // Fechar o menu sem escolher nada não é erro
    if (!/cancel/i.test(String(err?.message || err))) throw err;
  }
  return true;
};
