import {supabase} from '../supabase.js';
const form=document.querySelector('#login-form');
form?.addEventListener('submit',async e=>{e.preventDefault();const error=document.querySelector('#login-error');error.textContent='';if(!supabase){error.textContent='Supabase no está configurado. Consulta README.md.';return;}const fd=new FormData(form);const {error:err}=await supabase.auth.signInWithPassword({email:fd.get('email'),password:fd.get('password')});if(err){error.textContent='No se ha podido iniciar sesión. Comprueba tus credenciales.';return;}location.href='index.html';});
