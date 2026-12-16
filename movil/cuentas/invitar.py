"""Emite una invitación de registro. La invitación en claro solo se enseña en la GUI."""
import argparse, hashlib, os, secrets, signal, subprocess, time, tkinter as tk
from pathlib import Path
from urllib.request import urlopen

base=Path(__file__).resolve().parent
local='http://localhost:18872'
cloud='https://isymarket-cuentas-practica.danielbaanksyy.workers.dev'

def show(origin, invite):
    root=tk.Tk()
    root.title('ISyMarket · Invitación de práctica')
    root.configure(bg='#f7f5ee',padx=28,pady=24)
    def line(text,size=12):
        tk.Label(root,text=text,bg='#f7f5ee',fg='#073e35',font=('Sans',size),justify='left').pack(anchor='w',pady=6)
    line('Crea una cuenta de práctica',18)
    line(origin)
    line('Usa este código una sola vez. Elige un alias, un correo\nterminado en .test y una contraseña exclusiva.')
    field=tk.Entry(root,width=32,font=('Monospace',15),justify='center')
    field.insert(0,invite)
    field.configure(state='readonly')
    field.pack(pady=12,fill='x')
    def open_site():
        subprocess.Popen(['xdg-open',origin],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    tk.Button(root,text='Abrir Mi cuenta',bg='#075e50',fg='white',command=open_site,pady=8).pack(fill='x')
    line('Cerrar esta ventana oculta el código.\nUna nueva invitación invalida la anterior.',10)
    root.mainloop()

def main():
    parser=argparse.ArgumentParser()
    mode=parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--local',action='store_true')
    mode.add_argument('--cloud',action='store_true')
    parser.add_argument('wrangler',nargs='+')
    args=parser.parse_args()
    invite=secrets.token_urlsafe(18)
    digest=hashlib.sha256(invite.encode()).hexdigest()
    env={**os.environ,'WRANGLER_SEND_METRICS':'false'}
    config=str(base/'wrangler.toml')
    if args.cloud:
        subprocess.run([*args.wrangler,'secret','put','INVITACION_SHA256','--config',config],
                       env=env,input=digest,text=True,check=True)
        show(cloud,invite)
        return
    cmd=[*args.wrangler,'dev','--local','--config',config,'--ip','127.0.0.1','--port','18872',
         '--persist-to',str(base/'.wrangler'/'practica'),'--var','ORIGIN:'+local,
         '--var','INVITACION_SHA256:'+digest]
    proc=subprocess.Popen(cmd,env=env,start_new_session=True)
    try:
        for _ in range(100):
            if proc.poll() is not None:raise RuntimeError('El servicio se detuvo.')
            try:
                with urlopen(local+'/auth/me',timeout=1) as res:
                    if res.status==200:break
            except OSError:pass
            time.sleep(.2)
        else:raise RuntimeError('El servicio local no respondió.')
        show(local,invite)
        proc.wait()
    except KeyboardInterrupt:pass
    finally:
        if proc.poll() is None:
            os.killpg(proc.pid,signal.SIGTERM)
            proc.wait(timeout=12)

if __name__=='__main__':main()
