import QRCode from 'qrcode';

// Gera o QR code do Pix como imagem SVG embutida (data URI).
// O código vira os quadradinhos do QR, nunca HTML: não há como injetar marcação na página.
// No staging da Juntos Se Faz o código não é pagável; a tela avisa isso ao lado do QR.
export async function qrPixDataUri(pixCode: string): Promise<string> {
  const svg = await QRCode.toString(pixCode, {
    type: 'svg',
    errorCorrectionLevel: 'M',
    margin: 1,
    color: { dark: '#121212', light: '#ffffff' },
  });
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}
