const d=document.querySelector('#preview'),btn=d.querySelector('#simulate');
document.querySelectorAll('a').forEach(a=>a.onclick=e=>{
 e.preventDefault();const push=a.hash==='#push.html',direct=a.hash==='#direct';
 d.querySelector('h2').textContent=push?'Advertising notifications':direct?'View ad':'Sponsored page';
 d.querySelector('p').textContent=push?'Optional sponsored messages are separate from match alerts. This preview will not request permission.':direct?'The existing link opens an external offer.':'Continuing may open an advertiser in another tab. No external tabs will open in this demo.';
 btn.textContent=push?'Preview notification':'Preview advertiser tab';
 btn.onclick=()=>{d.querySelector('h2').textContent=push?'Gyro · Sponsored notification':'Advertiser tab · Demo';d.querySelector('p').textContent='Sample sponsor · Explore the new gaming collection.';btn.hidden=true;btn.style.display='none'};
 btn.hidden=false;btn.style.display='flex';d.showModal()
});

document.getElementById('close-preview').onclick = () => d.close();
