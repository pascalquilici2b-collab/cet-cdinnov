import {createRoot} from 'react-dom/client';
import {PDFPreview} from './billing-pdf-preview';
export function mountExpensePreview(element:HTMLElement,file:Blob){const root=createRoot(element);root.render(<PDFPreview record={null} file={file}/>);return ()=>root.unmount();}

export async function expenseReceiptType(file:Blob,legacyType=''){
  const header=String.fromCharCode(...new Uint8Array(await file.slice(0,12).arrayBuffer()));
  if(header.startsWith('%PDF-'))return 'application/pdf';
  if(header.startsWith('\x89PNG\r\n\x1a\n'))return 'image/png';
  if(header.startsWith('\xff\xd8\xff'))return 'image/jpeg';
  if(/^GIF8[79]a/.test(header))return 'image/gif';
  if(header.startsWith('RIFF')&&header.endsWith('WEBP'))return 'image/webp';

  const supported=/^(?:application\/pdf|image\/(?:png|jpeg|gif|webp|avif|bmp|heic|heif|tiff))$/;
  return [file.type,legacyType].map(type=>String(type||'').toLowerCase().split(';',1)[0].trim()).find(type=>supported.test(type))||'';
}

export function mountExpenseReceipt(element:HTMLElement,download:HTMLAnchorElement,file:Blob,type:string,name?:string){
  const image=type.startsWith('image/');
  // Only raster previews use a typed Blob URL. PDFs render from bytes.
  const url=URL.createObjectURL(file.slice(0,file.size,image?type:'application/octet-stream'));
  download.href=url;
  download.download=name||(type?'justificatif.'+type.split('/')[1]:'justificatif');

  let root:ReturnType<typeof createRoot>|undefined;
  function showMessage(message:string){
    const feedback=document.createElement('p');
    feedback.setAttribute('role','status');
    feedback.textContent=message;
    element.replaceChildren(feedback);
  }
  if(file.size>20*1024*1024)showMessage('Ce fichier est trop volumineux pour l’aperçu. Téléchargez-le pour l’ouvrir.');
  else if(type==='application/pdf'){
    element.classList.add('bill-app');
    root=createRoot(element);
    root.render(<PDFPreview record={null} file={file} fitWidth/>);
  }else if(image){
    const img=document.createElement('img');
    img.className='finance-receipt-image';
    img.alt='Justificatif';
    img.onerror=()=>showMessage('Cette image ne peut pas être affichée ici. Téléchargez le fichier pour l’ouvrir.');
    img.src=url;
    element.append(img);
  }else showMessage('Ce format ne peut pas être affiché ici. Téléchargez le fichier pour l’ouvrir.');

  return ()=>{root?.unmount();URL.revokeObjectURL(url);};
}
