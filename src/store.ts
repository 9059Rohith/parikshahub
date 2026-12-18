import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { S3Client, PutObjectCommand, GetObjectCommand, CreateBucketCommand, HeadBucketCommand } from '@aws-sdk/client-s3';
import { join } from 'node:path';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { hash } from './domain.js';
const bucket='pariksha-objects';
const directory=join(process.env.LOCAL_DATA_DIR??'.local','objects');
export function objects(endpoint=process.env.S3_ENDPOINT) {
  const client=endpoint?new S3Client({endpoint,region:'us-east-1',forcePathStyle:true,credentials:{accessKeyId:process.env.S3_USER??'localminio',secretAccessKey:process.env.S3_PASSWORD??'local-minio-demo'}}):null;
  async function put(data:Buffer){
    const key=hash(data);
    if(client){await client.send(new PutObjectCommand({Bucket:bucket,Key:key,Body:data}));}
    else {await mkdir(directory,{recursive:true});await writeFile(join(directory,key),data);}
    return key;
  }
  async function get(key:string){
    if(!/^[a-f0-9]{64}$/.test(key))throw new Error('Invalid object key');
    if(!client)return readFile(join(directory,key));
    const object=await client.send(new GetObjectCommand({Bucket:bucket,Key:key}));
    return Buffer.from(await object.Body!.transformToByteArray());
  }
  async function init(){
    if(!client)return;
    try {await client.send(new HeadBucketCommand({Bucket:bucket}));}
    catch {try{await client.send(new CreateBucketCommand({Bucket:bucket}));}catch(e){if((e as Error).name!=='BucketAlreadyOwnedByYou')throw e;}}
  }
  return {put,get,init};
}
export async function cardPdf(data:{candidate:string;version:number;seat:string;photo:string;name:string;shift:number;token:string}, read:(key:string)=>Promise<Buffer>){
  const qr=await QRCode.toBuffer((process.env.PUBLIC_ORIGIN??'http://localhost:8080')+'/api/verify/'+data.token);
  const photo=/^[a-f0-9]{64}$/.test(data.photo)?await read(data.photo):null;
  const pdf=new PDFDocument({size:'A5',margin:35,info:{CreationDate:new Date(0)}});
  const chunks:Buffer[]=[];
  const ended=new Promise<Buffer>((resolve,reject)=>{pdf.on('data',b=>chunks.push(b));pdf.on('end',()=>resolve(Buffer.concat(chunks)));pdf.on('error',reject);});
  pdf.fontSize(12).text('SAPTAGIRI STATE RECRUITMENT BOARD');
  pdf.moveDown().fontSize(23).text('ParikshaHub Admit Card');
  pdf.moveDown().fontSize(12).text(data.name).text('Candidate: '+data.candidate).text('Centre: '+data.seat).text('Shift: '+data.shift).text('Issue: '+data.version);
  if(photo)pdf.moveDown().image(photo,{fit:[85,100]});
  pdf.moveDown().image(qr,{fit:[135,135]});
  pdf.moveDown().fontSize(10).text('Scan to confirm whether this card is current.');
  pdf.end();return ended;
}
