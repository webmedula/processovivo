/**
 * Equipe do escritório (v0.74.0): o estagiário com os processos que o advogado atribuiu.
 *
 * Três telas num arquivo só, para `script.ts` não crescer:
 * - **aceitar o convite**: o link chega como `/?convite=<token>`; o token é lido UMA vez e
 *   apagado da barra na hora (`replaceState`, como o `?recuperar=`), e a tela de aceite abre
 *   por cima de tudo. Aceitar abre a sessão do estagiário e recarrega a página;
 * - **a aba "Equipe" do menu** (v0.78.0; só o titular, só com o recurso ligado — `gerencia` em
 *   `GET /v1/equipe/eu` mostra o item): convidar por e-mail, copiar o link (vale uma vez, 7 dias),
 *   cancelar convite, escolher os processos e as áreas de cada estagiário e encerrar o acesso.
 *   Até a 0.77.0 isso era um cartão em "Minha conta"; lá ficou só um atalho (`atalho`). A aba é a
 *   casa de tudo o que vier sobre equipe;
 * - **o modo estagiário**: `GET /v1/equipe/eu` diz se a sessão é de estagiário; a página ganha a
 *   classe `pv-membro`, que esconde o que ele não usa (Buscar, Vigilância, Meus acessos,
 *   acompanhar/deixar de acompanhar) e uma faixa diz de qual escritório ele é. Calendário e
 *   Custos só aparecem com a área liberada (v0.76.0): classes `pv-area-calendario`,
 *   `pv-area-custos` e `pv-area-assinatura`; o feed do calendário nunca aparece para ele.
 *   **Esconder não é a trava**: o servidor nega tudo o que não está na lista fechada
 *   (`plugins/acessoDoMembro.ts`) — a tela só não oferece o que daria 403.
 *
 * Toda frase é FIXA aqui; nada de texto do servidor além de nomes, e-mails e números, que
 * passam por `esc()`. O link do convite fica só na memória da página.
 */
export const ESTILOS_EQUIPE = `
.pv-membro:not(.pv-area-calendario) #nav-calendario,
.pv-membro:not(.pv-area-custos) #nav-custos,.pv-membro:not(.pv-area-custos) #cust-abrir,
.pv-membro #cal-assinar,.pv-membro #cal-feed,.pv-membro #nav-buscar,
.pv-membro #nav-vigilancia,.pv-membro #nav-equipe,.pv-membro #nav-credenciais,.pv-membro #acompanhar,
.pv-membro #parar,.pv-membro #bt-lote,.pv-membro #sincronizar,.pv-membro #ir-buscar,
.pv-membro #ir-cred{display:none!important}
.eq-areas{display:flex;flex-wrap:wrap;gap:6px 18px;margin:8px 0 2px;padding:0;border:0;min-width:0}
.eq-areas legend{padding:0;font-size:12.5px;color:var(--tinta2);margin-bottom:4px}
.eq-areas label{display:flex;gap:8px;align-items:center;min-height:32px;cursor:pointer;font-size:13.5px}
.eq-areas input{width:18px;height:18px;margin:0;flex:none}
.eq-faixa{margin:0 0 12px;padding:8px 12px;border-radius:var(--r);background:var(--acento-bg);
  color:var(--tinta);font-size:13.5px}
.eq-membro{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;justify-content:space-between;
  padding:10px 0;border-top:1px solid var(--linha)}
.eq-membro:first-child{border-top:0}
.eq-membro .eq-id{min-width:0;overflow-wrap:anywhere}
.eq-acoes{display:flex;flex-wrap:wrap;gap:8px}
.eq-form{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;margin-top:12px}
.eq-form input{flex:1 1 220px;min-width:0}
.eq-link{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:10px}
.eq-link input{flex:1 1 260px;min-width:0;font-family:var(--mono);font-size:12.5px}
.eq-lista{max-height:min(50vh,420px);overflow:auto;border:1px solid var(--linha);border-radius:var(--r);
  margin-top:8px;padding:4px 8px}
.eq-lista label{display:flex;gap:10px;align-items:flex-start;padding:7px 0;border-top:1px solid var(--linha2);
  cursor:pointer;min-width:0}
.eq-lista label:first-child{border-top:0}
.eq-lista input{margin-top:3px;flex:none;width:18px;height:18px}
.eq-lista .eq-num{font-family:var(--mono);font-size:13px}
.eq-lista .eq-cli{color:var(--tinta2);font-size:12.5px;overflow-wrap:anywhere}
.eq-sobre{position:fixed;inset:0;z-index:1000;background:var(--fundo);overflow:auto;
  display:flex;align-items:flex-start;justify-content:center;padding:48px 16px}
.eq-sobre .cartao{width:100%;max-width:440px}
.eq-msg{margin-top:10px;font-size:13.5px}
.eq-aba{max-width:880px}
.eq-aba .eq-tit{margin:0 0 12px;font-size:22px}
.eq-msg.erro{color:var(--erro)}
.eq-msg.ok{color:var(--verde-tinta)}
`;

export const SCRIPT_EQUIPE = String.raw`
(function(){
function pv(){return window.__pv}
function $(i){return document.getElementById(i)}
function esc(s){return pv().esc(s)}

/* As áreas que o advogado libera por pessoa (v0.76.0), na ordem do servidor. */
var AREAS={calendario:'Calendário',custos:'Custos',assinatura:'Assinatura e pagamento'};
var MOTIVOS={
  email_invalido:'Confira o e-mail digitado.',
  email_ja_tem_conta:'Este e-mail já tem uma conta no Processo Vivo. Convide outro e-mail.',
  email_do_titular:'Este é o e-mail da sua própria conta.',
  limite_de_membros:'A equipe chegou ao limite de pessoas.',
  limite_de_convites:'Há convites demais esperando resposta. Cancele algum antes.',
  convite_invalido:'Este convite não vale mais. Peça um link novo ao advogado.',
  membro_desconhecido:'Esta pessoa não está mais na equipe.',
  processo_fora_da_carteira:'Algum processo escolhido não está mais em Meus processos. Recarregue e tente de novo.',
  indisponivel:'A equipe não está disponível no momento.',
  somente_o_titular:'Só o advogado responsável pela conta gerencia a equipe.'
};
function frase(e,padrao){
  var m=e&&e.detalhes&&e.detalhes.motivo;
  return MOTIVOS[m]||padrao;
}
function msg(alvo,texto,tipo){
  var a=$(alvo);if(!a)return;
  a.innerHTML=texto?'<div class="eq-msg '+(tipo||'')+'" role="status">'+esc(texto)+'</div>':'';
}

/* ---------- aceitar o convite ---------- */
var token='';
try{
  var busca=new URLSearchParams(location.search);
  token=busca.get('convite')||'';
  if(token){
    busca.delete('convite');
    var resto=busca.toString();
    history.replaceState(null,'',location.pathname+(resto?'?'+resto:''));
  }
}catch(e){token=''}

function telaConvite(){
  var raiz=document.createElement('div');
  raiz.className='eq-sobre';raiz.id='eq-convite';
  raiz.setAttribute('role','dialog');raiz.setAttribute('aria-modal','true');
  raiz.setAttribute('aria-labelledby','eq-convite-titulo');
  raiz.innerHTML='<div class="cartao"><h2 id="eq-convite-titulo" tabindex="-1">Convite para a equipe</h2>'+
    '<div id="eq-convite-corpo"><div class="nota">Conferindo o convite…</div></div></div>';
  document.body.appendChild(raiz);
  $('eq-convite-titulo').focus();
  fetch('/v1/equipe/convite/consultar',{method:'POST',credentials:'same-origin',
    headers:{'content-type':'application/json'},body:JSON.stringify({token:token})})
    .then(function(r){return r.json().then(function(b){return {ok:r.ok,b:b}})})
    .then(function(x){
      var corpo=$('eq-convite-corpo');
      if(!x.ok){
        corpo.innerHTML='<div class="eq-msg erro" role="status">'+esc(MOTIVOS.convite_invalido)+'</div>'+
          '<div style="margin-top:14px"><button type="button" class="bt bt2" id="eq-convite-sair">Ir para a entrada</button></div>';
        $('eq-convite-sair').addEventListener('click',function(){location.replace('/')});
        return;
      }
      var b=x.b||{};
      corpo.innerHTML='<p>'+(b.escritorio?esc(b.escritorio)+' convidou você':'Você foi convidado')+
        ' para acompanhar processos do escritório no Processo Vivo. Você verá só os processos que o advogado escolher.</p>'+
        '<label class="rotulo" for="eq-c-email">E-mail</label><input id="eq-c-email" value="'+esc(b.email||'')+'" readonly>'+
        '<label class="rotulo" for="eq-c-nome">Seu nome</label><input id="eq-c-nome" autocomplete="name" maxlength="120">'+
        '<label class="rotulo" for="eq-c-senha">Crie uma senha</label><input id="eq-c-senha" type="password" autocomplete="new-password">'+
        '<div class="nota">Pelo menos 10 caracteres.</div>'+
        '<div id="eq-c-msg"></div>'+
        '<div style="margin-top:16px"><button type="button" class="bt" id="eq-c-aceitar">Aceitar e entrar</button></div>';
      $('eq-c-nome').focus();
      $('eq-c-aceitar').addEventListener('click',aceitar);
    })
    .catch(function(){
      $('eq-convite-corpo').innerHTML='<div class="eq-msg erro" role="status">Não foi possível conferir o convite agora. Recarregue a página.</div>';
    });
}

function aceitar(){
  var nome=($('eq-c-nome').value||'').trim(),senha=$('eq-c-senha').value||'';
  if(!nome){msg('eq-c-msg','Informe o seu nome.','erro');$('eq-c-nome').focus();return}
  if(senha.length<10){msg('eq-c-msg','A senha precisa de pelo menos 10 caracteres.','erro');$('eq-c-senha').focus();return}
  var bt=$('eq-c-aceitar');bt.disabled=true;
  fetch('/v1/equipe/convite/aceitar',{method:'POST',credentials:'same-origin',
    headers:{'content-type':'application/json'},body:JSON.stringify({token:token,nome:nome,senha:senha})})
    .then(function(r){return r.json().then(function(b){return {ok:r.ok,b:b}})})
    .then(function(x){
      if(x.ok){token='';location.replace('/');return}
      bt.disabled=false;
      var m=x.b&&x.b.detalhes&&x.b.detalhes.motivo;
      msg('eq-c-msg',MOTIVOS[m]||(x.b&&x.b.erro==='REQUISICAO_INVALIDA'?'Confira o nome e a senha.':'Não foi possível aceitar agora. Tente de novo.'),'erro');
    })
    .catch(function(){bt.disabled=false;msg('eq-c-msg','Não foi possível aceitar agora. Tente de novo.','erro')});
}

if(token)telaConvite();

/* ---------- modo estagiário ---------- */
var eu=null;
function faixa(){
  if(!eu||!eu.membro)return;
  var c=$('conteudo');if(!c||$('eq-faixa'))return;
  var d=document.createElement('div');
  d.className='eq-faixa';d.id='eq-faixa';d.setAttribute('role','note');
  d.textContent=(eu.escritorio?'Escritório de '+eu.escritorio+' · ':'')+
    (eu.processos===1?'1 processo atribuído a você':eu.processos+' processos atribuídos a você');
  c.insertAdjacentElement('afterbegin',d);
}
var aoIniciarAnterior=window.__pvAoIniciar;
window.__pvAoIniciar=function(){
  if(aoIniciarAnterior)aoIniciarAnterior();
  pv().api('/v1/equipe/eu').then(function(r){
    eu=r||null;
    var raiz=document.documentElement,ehMembro=!!(eu&&eu.membro);
    raiz.classList.toggle('pv-membro',ehMembro);
    var nav=$('nav-equipe');if(nav)nav.classList.toggle('oculto',ehMembro||!(eu&&eu.gerencia===true));
    var liberadas=ehMembro&&eu.areas?eu.areas:[];
    Object.keys(AREAS).forEach(function(a){raiz.classList.toggle('pv-area-'+a,liberadas.indexOf(a)>=0)});
    if(eu&&eu.membro){
      faixa();
      var c=$('conteudo');
      if(c&&window.MutationObserver)new MutationObserver(faixa).observe(c,{childList:true});
    }
  }).catch(function(){});
};

/* ---------- a aba "Equipe" (e o atalho em Minha conta) ---------- */
var linkNovo=null;   /* {email, link} do último convite criado, só na memória */
var editando=null;   /* id do estagiário cujos processos estão abertos */

function reaisEq(c){return (c/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}

var INDISPONIVEL='<div class="cartao"><div class="nota">A equipe não está disponível para esta conta.</div></div>';

/* A aba: título fixo e o painel da equipe. Quem chegar por endereço sem poder gerenciar lê a frase fixa. */
function ver(alvo){
  alvo.innerHTML='<div class="eq-aba"><h2 class="eq-tit" id="eq-tit" tabindex="-1">Equipe</h2>'+
    '<div id="eq-cartao"><div class="nota">Carregando…</div></div></div>';
  if(eu&&eu.membro){$('eq-cartao').innerHTML=INDISPONIVEL;return}
  cartao();
}

/* Em Minha conta fica só o caminho para a aba (o cartão morava ali até a 0.77.0). */
function atalho(){
  var alvo=$('eq-atalho');if(!alvo)return;
  pv().api('/v1/equipe').then(function(r){
    alvo=$('eq-atalho');
    if(!alvo||!r||r.disponivel!==true){if(alvo)alvo.innerHTML='';return}
    var n=r.membros.length;
    alvo.innerHTML='<div class="cartao"><h3 class="sec">Equipe</h3>'+
      '<div class="nota">'+(n===0?'Ninguém na equipe ainda.':(n===1?'1 pessoa':n+' pessoas')+' na equipe.')+
      ' Convites, processos e áreas de cada pessoa ficam na aba Equipe.</div>'+
      '<div style="margin-top:10px"><button type="button" class="bt bt2" id="eq-ir">Abrir a Equipe</button></div></div>';
    $('eq-ir').addEventListener('click',function(){if(window.__processovivo_ir)window.__processovivo_ir('equipe')});
  }).catch(function(){});
}

function cartao(){
  var alvo=$('eq-cartao');if(!alvo)return;
  pv().api('/v1/equipe').then(function(r){
    alvo=$('eq-cartao');
    if(!alvo)return;
    if(!r||r.disponivel!==true){alvo.innerHTML=INDISPONIVEL;return}
    var h='<div class="cartao"><h3 class="sec">Pessoas da equipe</h3>'+
      '<div class="nota">Convide estagiários e escolha os processos que cada um acompanha. '+
      'Eles veem só esses processos, usam as peças e a IA pelo seu acesso ao tribunal (sem ver a sua senha) '+
      'e recebem o e-mail de atualizações dos processos deles. Calendário, custos e assinatura ficam fechados até você liberar '+
      'para cada pessoa; calendário e custos liberados mostram só os processos dela. A senha do tribunal e a equipe ficam só com você.</div>';
    /* v0.77.0: o preço vem do servidor (editável no /admin); sem cobrança ligada, nada se fala de valor. */
    var preco=r.cobranca&&r.cobranca.precoPorMembroEmCentavos>0?r.cobranca.precoPorMembroEmCentavos:0;
    if(preco){
      h+='<div class="nota eq-preco">Cada estagiário que aceitar o convite acrescenta '+esc(reaisEq(preco))+
        ' por mês à sua assinatura, a partir da próxima cobrança. Ao encerrar o acesso, o valor sai na cobrança seguinte.</div>';
    }
    h+='<div style="margin-top:12px">';
    if(r.membros.length===0)h+='<div class="nota">Ninguém na equipe ainda.</div>';
    r.membros.forEach(function(m){
      h+='<div class="eq-membro"><div class="eq-id"><div class="tt">'+esc(m.nome)+'</div>'+
        '<div class="nota" style="margin-top:2px">'+esc(m.email)+' · '+
        (m.processos===1?'1 processo':m.processos+' processos')+'</div></div>'+
        '<div class="eq-acoes"><button type="button" class="bt bt2" data-eq="processos" data-id="'+esc(m.id)+'">Escolher processos</button>'+
        '<button type="button" class="bt bt2" data-eq="encerrar" data-id="'+esc(m.id)+'" data-nome="'+esc(m.nome)+'">Encerrar acesso</button></div>'+
        areasDe(m)+'</div>';
      if(editando===m.id)h+='<div id="eq-proc"></div>';
    });
    h+='</div>';
    if(r.convites.length>0){
      h+='<h4 class="sec" style="margin-top:16px">Convites esperando resposta</h4>';
      r.convites.forEach(function(c){
        h+='<div class="eq-membro"><div class="eq-id">'+esc(c.email)+
          '<div class="nota" style="margin-top:2px">Vale até '+esc(pv().dt(c.expiraEm))+'</div></div>'+
          '<div class="eq-acoes"><button type="button" class="bt bt2" data-eq="cancelar" data-id="'+esc(c.id)+'">Cancelar convite</button></div></div>';
      });
    }
    h+='<div class="eq-form"><div style="flex:1 1 220px;min-width:0"><label class="rotulo" for="eq-email">E-mail do estagiário</label>'+
      '<input id="eq-email" type="email" autocomplete="off" maxlength="200" style="width:100%"></div>'+
      '<button type="button" class="bt" id="eq-convidar">Convidar</button></div>'+
      '<div id="eq-link"></div><div id="eq-aviso"></div></div>';
    alvo.innerHTML=h;
    pintarLink();
    $('eq-convidar').addEventListener('click',convidar);
    $('eq-email').addEventListener('keydown',function(ev){if(ev.key==='Enter')convidar()});
    alvo.querySelectorAll('[data-eq]').forEach(function(b){b.addEventListener('click',acao)});
    alvo.querySelectorAll('[data-eq-area]').forEach(function(c){c.addEventListener('change',mudarArea)});
    if(editando&&$('eq-proc'))abrirProcessos(editando);
  }).catch(function(e){
    var a=$('eq-cartao');if(!a)return;
    a.innerHTML=e&&(e.status===403||e.status===404)?INDISPONIVEL
      :'<div class="cartao"><div class="eq-msg erro" role="status">Não foi possível carregar a equipe agora.</div></div>';
  });
}

/* Uma caixa por área. Marcar ou desmarcar grava na hora (o conjunto inteiro da pessoa). */
function areasDe(m){
  var tem=m.areas||[];
  var h='<fieldset class="eq-areas" style="flex-basis:100%"><legend>Liberar para '+esc(m.nome)+'</legend>';
  Object.keys(AREAS).forEach(function(a){
    var id='eq-a-'+m.id+'-'+a;
    h+='<label for="'+esc(id)+'"><input type="checkbox" id="'+esc(id)+'" data-eq-area="'+a+'" data-id="'+esc(m.id)+'"'+
      (tem.indexOf(a)>=0?' checked':'')+'>'+AREAS[a]+'</label>';
  });
  return h+'</fieldset>';
}
function mudarArea(ev){
  var c=ev.currentTarget,id=c.getAttribute('data-id');
  var caixas=[].filter.call(document.querySelectorAll('[data-eq-area]'),function(x){return x.getAttribute('data-id')===id});
  var areas=caixas.filter(function(x){return x.checked}).map(function(x){return x.getAttribute('data-eq-area')});
  caixas.forEach(function(x){x.disabled=true});
  pv().api('/v1/equipe/membros/'+encodeURIComponent(id)+'/areas',{method:'PUT',body:{areas:areas}})
    .then(function(){
      caixas.forEach(function(x){x.disabled=false});
      msg('eq-aviso',(c.checked?'Liberado: ':'Fechado: ')+AREAS[c.getAttribute('data-eq-area')]+'.','ok');
      c.focus();
    })
    .catch(function(e){
      c.checked=!c.checked;
      caixas.forEach(function(x){x.disabled=false});
      msg('eq-aviso',frase(e,'Não foi possível salvar agora. Tente de novo.'),'erro');
      c.focus();
    });
}

function pintarLink(){
  var a=$('eq-link');if(!a)return;
  if(!linkNovo){a.innerHTML='';return}
  a.innerHTML='<div class="eq-msg ok" role="status">'+(linkNovo.enviadoPorEmail
      ?'Convite enviado para '+esc(linkNovo.email)+'. Se preferir, mande também este link:'
      :'Convite criado para '+esc(linkNovo.email)+'. Mande este link a ele (vale uma vez, por 7 dias):')+'</div>'+
    '<div class="eq-link"><input id="eq-link-txt" readonly value="'+esc(linkNovo.link)+'" aria-label="Link do convite">'+
    '<button type="button" class="bt bt2" id="eq-copiar">Copiar link</button></div>';
  $('eq-copiar').addEventListener('click',function(){
    var i=$('eq-link-txt');i.select();
    var ok=function(){msg('eq-aviso','Link copiado.','ok')};
    if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(i.value).then(ok,function(){msg('eq-aviso','Selecione o link e copie.','erro')});
    else msg('eq-aviso','Selecione o link e copie.','erro');
  });
}

function convidar(){
  var email=($('eq-email').value||'').trim();
  if(!email){msg('eq-aviso','Informe o e-mail.','erro');$('eq-email').focus();return}
  var bt=$('eq-convidar');bt.disabled=true;
  pv().api('/v1/equipe/convites',{method:'POST',body:{email:email}}).then(function(r){
    linkNovo={email:r.convite.email,link:r.link,enviadoPorEmail:r.enviadoPorEmail===true};
    cartao();
  }).catch(function(e){bt.disabled=false;msg('eq-aviso',frase(e,'Não foi possível convidar agora. Tente de novo.'),'erro')});
}

function acao(ev){
  var b=ev.currentTarget,id=b.getAttribute('data-id'),tipo=b.getAttribute('data-eq');
  if(tipo==='processos'){editando=editando===id?null:id;cartao();return}
  if(tipo==='cancelar'){
    b.disabled=true;
    pv().api('/v1/equipe/convites/'+encodeURIComponent(id),{method:'DELETE'})
      .then(function(){linkNovo=null;cartao()})
      .catch(function(e){b.disabled=false;msg('eq-aviso',frase(e,'Não foi possível cancelar agora.'),'erro')});
    return;
  }
  if(tipo==='encerrar'){
    if(!confirm('Encerrar o acesso de '+b.getAttribute('data-nome')+'? A pessoa sai na hora e perde os processos atribuídos.'))return;
    b.disabled=true;
    pv().api('/v1/equipe/membros/'+encodeURIComponent(id),{method:'DELETE'})
      .then(function(){if(editando===id)editando=null;cartao()})
      .catch(function(e){b.disabled=false;msg('eq-aviso',frase(e,'Não foi possível encerrar agora.'),'erro')});
  }
}

function abrirProcessos(id){
  var a=$('eq-proc');if(!a)return;
  a.innerHTML='<div class="nota">Carregando os processos…</div>';
  Promise.all([
    pv().api('/v1/acompanhamentos'),
    pv().api('/v1/equipe/membros/'+encodeURIComponent(id)+'/processos')
  ]).then(function(rs){
    a=$('eq-proc');if(!a)return;
    var todos=(rs[0].acompanhamentos||[]);
    var marcados={};(rs[1].numeros||[]).forEach(function(n){marcados[n.replace(/\D/g,'')]=true});
    var h='<label class="rotulo" for="eq-filtro">Buscar pelo número ou cliente</label>'+
      '<input id="eq-filtro" autocomplete="off" style="width:100%">'+
      '<div class="eq-lista" id="eq-lista">';
    todos.forEach(function(p){
      var num=String(p.numero||''),dig=num.replace(/\D/g,'');
      h+='<label data-busca="'+esc((dig+' '+num+' '+(p.cliente||'')).toLowerCase())+'"><input type="checkbox" value="'+esc(dig)+'"'+(marcados[dig]?' checked':'')+'>'+
        '<span><span class="eq-num">'+esc(num)+'</span>'+(p.cliente?'<br><span class="eq-cli">'+esc(p.cliente)+'</span>':'')+'</span></label>';
    });
    if(todos.length===0)h+='<div class="nota">Nenhum processo em Meus processos.</div>';
    h+='</div><div class="nota" id="eq-cont"></div>'+
      '<div class="eq-acoes" style="margin-top:10px"><button type="button" class="bt" id="eq-salvar">Salvar processos</button>'+
      '<button type="button" class="bt bt2" id="eq-fechar">Fechar</button></div><div id="eq-proc-msg"></div>';
    a.innerHTML=h;
    var contar=function(){
      var n=a.querySelectorAll('#eq-lista input:checked').length;
      $('eq-cont').textContent=(n===1?'1 processo marcado':n+' processos marcados')+' de '+todos.length+'.';
    };
    contar();
    $('eq-lista').addEventListener('change',contar);
    $('eq-filtro').addEventListener('input',function(){
      var t=this.value.trim().toLowerCase(),tDig=t.replace(/\D/g,'');
      a.querySelectorAll('#eq-lista label').forEach(function(l){
        var s=l.getAttribute('data-busca')||'';
        l.style.display=!t||s.indexOf(t)>=0||(tDig.length>=4&&s.indexOf(tDig)>=0)?'':'none';
      });
    });
    $('eq-fechar').addEventListener('click',function(){editando=null;cartao()});
    $('eq-salvar').addEventListener('click',function(){
      var nums=[].map.call(a.querySelectorAll('#eq-lista input:checked'),function(i){return i.value});
      var bt=$('eq-salvar');bt.disabled=true;
      pv().api('/v1/equipe/membros/'+encodeURIComponent(id)+'/processos',{method:'PUT',body:{numeros:nums}})
        .then(function(){editando=null;cartao();msg('eq-aviso','Processos salvos.','ok')})
        .catch(function(e){bt.disabled=false;msg('eq-proc-msg',frase(e,'Não foi possível salvar agora. Tente de novo.'),'erro')});
    });
  }).catch(function(){
    if($('eq-proc'))$('eq-proc').innerHTML='<div class="eq-msg erro" role="status">Não foi possível carregar os processos agora.</div>';
  });
}

window.__pvEquipe={ver:ver,atalho:atalho,cartao:cartao,membro:function(){return !!(eu&&eu.membro)}};
})();
`;
