const readline = require('node:readline/promises');
const { stdin, stdout } = require('node:process');
const mysql = require('mysql2/promise');
const { info } = require('node:console');

const CONFIG = {
  host: 'localhost',
  user: 'root',
  password: '777lGa777*',
  database: 'talkchat',
  charset: 'utf8mb4',
  allowPublicKeyRetrieval: true,
};

const sessao = { token: null, tipo: null };

const rl = readline.createInterface({ input: stdin, output: stdout });
const ler = (mensagem) => rl.question(mensagem);

async function chamar(conexao, sql, params) {
  try {
    await conexao.query(sql, params);
    return true;
  } catch (err) {
    console.error(err.sqlMessage || err.message);
    return false;
  }
}

async function consultar(conexao, sql, params = []){
  try{
    const[linhas] = await conexao.execute(sql, params);
    return linhas;
  } catch (err){
    console.error('Erro na consulta: ', err,sqlMessage || err.message);
    return null;
  }
}

async function cadastrar(conexao) {
  const nome = await ler('Nome: ');
  const email = await ler('E-mail: ');
  const cpf = await ler('CPF (11 dígitos): ');
  const senha = await ler('Senha (mín. 8 caracteres): ');
  const tipo = await ler('Tipo (comum/gestor): ');

  let token;

  if (tipo === 'gestor') {
    token = sessao.token;
  } else {
    token = null;
  }

  const ok = await chamar(conexao, 'CALL cadastrar_usuario(?, ?, ?, ?, ?, ?)',[nome, email, cpf, senha, tipo, token]);
  if (ok) console.log('Usuário cadastrado com sucesso.');
}

async function fazerLogin(conexao) {
  if (sessao.token) {
    console.log('Já existe um usuário logado. Faça logout antes.');
    return;
  }

  const cpf = await ler('CPF: ');
  const senha = await ler('Senha: ');
  const tipo = await ler('Tipo de conta (comum/gestor): ');

  const ok = await chamar(conexao, 'CALL login_usuario(?, ?, ?, @resultado, @token)', [cpf, senha, tipo]);
  if (!ok) return;

  const [linhas] = await conexao.query('SELECT @resultado AS resultado, @token AS token');
  const resultado = Number(linhas[0].resultado);
  const token = linhas[0].token;

  if (resultado === -1) {
    console.log('Conta desativada.');
  } else if (!(resultado > 0) || !token) {
    console.log('CPF, senha ou tipo de conta inválidos.');
  } else {
    sessao.token = token;
    sessao.tipo = tipo;
    console.log(`Login realizado. ID do usuário: ${resultado} (conta ${tipo})`);
  }
}

async function fazerLogout(conexao) {
  if (!sessao.token) {
    console.log('Ninguém está logado.');
    return;
  }

  const ok = await chamar(conexao, 'CALL logout_usuario(?)', [sessao.token]);
  if (ok) {
    sessao.token = null;
    sessao.tipo = null;
    console.log('Logout realizado.');
  }
}

async function alterarDadosProprios(conexao){
  if (!sessao?.token) {
    console.log('Faça login primeiro.');
    return;
  }

  const senha_atual = await ler('Senha atual: ');
  const nomeInput = (await ler('Novo nome (Enter para manter): ')).trim();
  const emailInput = (await ler('Novo e-mail (Enter para manter): ')).trim();
  const senhaInput = await ler('Nova senha (mín. 8 caracteres, Enter para manter): ');

  const n_nome = nomeInput === '' ? null : nomeInput;
  const n_email = emailInput === '' ? null : emailInput;
  const n_senha = senhaInput === '' ? null : senhaInput;

  const ok = await chamar(conexao, 'call alterar_dados(?, ?, ?, ?, ?)', [sessao.token, senha_atual, n_nome, n_email, n_senha]);
  if (ok) {
    console.log('Dados alterados com sucesso.');
  }
}

async function verDadosUser(conexao) {
  if (!sessao?.token) {
    console.log('Faça login primeiro.');
    return;
  }

  const linhas = await consultar(conexao, 'SELECT validar_sessao(?) AS id_usuario', [sessao.token]);

  if (!linhas){
    return;
  }

  const idUsuario = linhas[0].id_usuario;

  const infos = await consultar(conexao,'SELECT id_usuario, nome, email FROM usuarios WHERE id_usuario = ?',[idUsuario]);
  if (!infos) return;

  console.log('=== DADOS DO USUÁRIO ===');
  console.table(infos);
}

async function enviarMensagem(conexao) {
  if (!sessao?.token) {
    console.log('Faça login primeiro.');
    return;
  }

  const destino = (await ler('ID do destinatário: ')).trim();

  if (Number(destino) <= 0) {
    console.log('ID inválido.');
    return;
  }

  const mensagem = await ler('Mensagem: ');

  const ok = await chamar(conexao, 'CALL enviar_mensagem_privada(?, ?, ?)',[sessao.token, Number(destino), mensagem]);
  if (ok) console.log('Mensagem enviada.');
}

async function verCaixaDeMensagens(conexao) {
  if (!sessao?.token) {
    console.log('Faça login primeiro.');
    return;
  }

  const linhas = await consultar(conexao, 'SELECT validar_sessao(?) AS id_usuario', [sessao.token]);

  if (!linhas) {
    return;
  }

  const idUsuario = linhas[0].id_usuario;

  const sql = `SELECT m.id_mensagem, u.nome AS remetente,
              CASE
              WHEN m.id_grupo IS NOT NULL THEN CONCAT('Grupo: ', g.nome)
              ELSE COALESCE(d.nome, u.nome)
              END AS destinatario, m.conteudo, m.enviado_em, m.editado_em
                FROM mensagens m
                JOIN usuarios u ON u.id_usuario = m.remetente_id
                LEFT JOIN conversa_participantes cp ON cp.id_conversa = m.id_conversa AND cp.id_usuario <> m.remetente_id
                LEFT JOIN usuarios d ON d.id_usuario = cp.id_usuario
                LEFT JOIN grupos g ON g.id_grupo = m.id_grupo
                WHERE (m.id_conversa IN (SELECT id_conversa
                                        FROM conversa_participantes
                                        WHERE id_usuario = ?)
                                      OR m.id_grupo IN (SELECT id_grupo
                                        FROM grupo_membros
                                        WHERE id_usuario = ? AND status_membro = 'ativo'))
                                        AND NOT EXISTS (SELECT 1
                                              FROM mensagem_usuario_status mus
                                              WHERE mus.id_mensagem = m.id_mensagem
                                                AND mus.usuario_id = ?
                                                AND mus.removida = TRUE)
                ORDER BY m.enviado_em DESC`;

  const mensagens = await consultar(conexao, sql, [idUsuario, idUsuario, idUsuario]);

  if (!mensagens) return;

  if (mensagens.length === 0) {
    console.log('\nNenhuma mensagem encontrada.');
    return;
  }

  console.log('\n=== CAIXA DE MENSAGENS ===');
  console.table(mensagens);
}

async function criarGrupo(conexao){
    if (!sessao?.token) {
    console.log('Faça login primeiro.');
    return;
    }

    const nome = (await ler('Nome do grupo: ')).trim();

    const ok = await chamar(conexao, 'call criar_grupo(?, ?, @id)', [sessao.token, nome]);

    if (ok) {
        const [linha] = await conexao.execute('SELECT @id as id_grupo');
        const id_grupo = linha[0]?.id_grupo;
        console.log (`Grupo criado com sucesso! ID do grupo: ${id_grupo}`);
    }
}

async function adicionarMembros(conexao){
    if (!sessao?.token) {
    console.log('Faça login primeiro.');
    return;
    }

    const grupo = (await ler ('ID do grupo: ')).trim();
    const usuario = (await ler('ID do usuário: ')).trim();
    const n_status = (await ler('Status do usuário (ativo ou expulso): ')).trim().toLowerCase();

    const ok = await chamar(conexao, 'call gerenciar_membros_grupo (?, ?, ?, ?)', [sessao.token, grupo, usuario, n_status]);

    if(ok){
        if(n_status === 'ativo'){
            console.log('Usuário adicionado ao grupo com sucesso');
        }
        else if(n_status === 'expulso'){
            console.log('Usuário expulso do grupo');
        }
    }
}

async function gerenciarCargoMembros(conexao){
    if (!sessao?.token) {
    console.log('Faça login primeiro.');
    return;
    }

    const grupo = (await ler('ID do grupo: ')).trim();
    const usuario = (await ler('ID do usuário: ')).trim();
    const n_cargo = (await ler('Novo cargo do usuário (membro ou admin): ')).trim().toLowerCase();

    const ok = await chamar(conexao, 'call gerenciar_cargo_grupo (?, ?, ?, ?)', [sessao.token, grupo, usuario, n_cargo]);

    if(ok){
        if(n_cargo === 'admin'){
            console.log('Usuário promovido a admin com suucesso');
        }
        else if (n_cargo === 'membro'){
            console.log('Cargo alterado para membro com sucesso');
        }
}
}

async function gerenciarDadosGrupo(conexao){
    if (!sessao?.token) {
    console.log('Faça login primeiro.');
    return;
    }

    const grupo = (await ler ('ID do grupo: ')).trim();
    const nomeInput = (await ler ('Novo nome do grupo (enter para manter): ')).trim();
    const statusInput = (await ler ('Novo status do grupo (1 - ativo / 0 - inativo, enter para manter: ')).trim().toLowerCase();

    if(statusInput !== '' && statusInput !== '1' && statusInput !== 0){
        console.log('Status inválido, digite 1 para ativo, 0 para inativo ou enter para manter');
        return;
    }

    const n_nome = nomeInput === '' ? null : nomeInput;
    const n_status = statusInput === '' ? null : Number(statusInput);

    const ok = await chamar(conexao, 'call gerenciar_dados_grupo(?, ?, ?, ?)', [sessao.token, grupo, n_nome, n_status]);

    if(ok){
        console.log('Mudanças alteradas com sucesso');
    }
}

async function enviarMensagemGrupo(conexao){
    if (!sessao?.token) {
        console.log('Faça login primeiro.');
        return;
    }

    const grupo = (await ler ('ID do grupo: ')).trim();
    const mensagem = (await ler ('Mensagem: ')).trim();

    const ok = await chamar(conexao, 'call enviar_mensagem_grupo(?, ?, ?)', [sessao.token, grupo, mensagem]);

    if(ok){
        console.log ('Mensagem enviada com sucesso');
    }
}

async function mensagemBroadcast(conexao){
    if (!sessao?.token) {
        console.log('Faça login primeiro.');
        return;
    }

    const grupos = (await ler('ID dos grupos separados por vírgula: ')).trim();
    const mensagem = (await ler ('Mensagem: ')).trim();

    if (!grupos) {
        console.log('Informe pelo menos um ID de grupo.');
        return;
    }

    const ok = await chamar(conexao, 'call mensagem_broadcast(?, ?, ?)', [sessao.token, grupos, mensagem]);

    if(ok){
        console.log ('Mensagem enviada com sucesso para os grupos');
    }
}

async function enviarDenuncia(conexao){
    if (!sessao?.token) {
        console.log('Faça login primeiro.');
        return;
    }

    const grupo = (await ler ('ID do grupo: ')).trim();
    const denunciado = (await ler ('Informe o ID do usuário: ')).trim();
    const motivo = (await ler('Informe o motivo da denuncia(spam, ofensa, conteudo_impróprio, outro): ')).trim().toLowerCase();

    const motivosValidos = ['spam', 'ofensa', 'conteudo_impróprio', 'outro'];

    if(!grupo || !denunciado){
        console.log('Informe o ID do grupo e o ID do usuário denunciado.');
        return;
    }

    if (!motivosValidos.includes(motivo)) {
        console.log('Informe o motivo de acordo com as opções (spam, ofensa, conteudo_impróprio, outro).');
        return;
    }

    const ok = await chamar(conexao, 'call enviar_denuncia(?, ?, ?, ?)', [sessao.token, grupo, denunciado, motivo]);

    if(ok){
        console.log('Denuncia enviada com sucesso');
    }
}

async function sairGrupo(conexao){
    if (!sessao?.token) {
        console.log('Faça login primeiro.');
        return;
    }

    const grupo = (await ler ('ID do grupo: ')).trim();

    if(!grupo){
      console.log('Informe o grupo');
      return;
    }

    const ok= await chamar(conexao, 'call sair_do_grupo(?, ?)', [sessao.token, grupo]);

    if(ok){
      console.log('Você saiu do grupo e não pode mais enviar mensagens');
    }
}

async function membrosGrupo(conexao) {
  if (!sessao?.token) {
    console.log('Faça login primeiro.');
    return;
  }

  const grupo = (await ler('Digite o ID do grupo: ')).trim();

  const linhas = await consultar(conexao, 'SELECT validar_sessao(?) AS id_usuario', [sessao.token]);
  if (!linhas) return;
  const idUsuario = linhas[0].id_usuario;

  const sql = `SELECT gm.id_usuario, u.nome, gm.status_membro, gm.cargo, gm.entrou_em
               FROM grupo_membros gm
               JOIN usuarios u ON u.id_usuario = gm.id_usuario
               WHERE gm.id_grupo = ?
                 AND EXISTS (SELECT 1
                             FROM grupo_membros gm2
                             WHERE gm2.id_grupo = gm.id_grupo
                               AND gm2.id_usuario = ?
                               AND gm2.status_membro = 'ativo')
               ORDER BY gm.entrou_em ASC`;

  const membros = await consultar(conexao, sql, [Number(grupo), idUsuario]);

  if (!membros) {
    return;
  }

  if (membros.length === 0) {
    console.log('\nNenhum membro encontrado ou você não tem acesso a esse grupo.');
    return;
  }

  console.log('\n=== MEMBROS DO GRUPO ===');
  console.table(membros);
}

async function gruposUsuario(conexao){
    if (!sessao?.token) {
      console.log('Faça login primeiro.');
      return;
    }

    const usuario = sessao.token;

    const sql = `SELECT g.id_grupo, g.nome, gm.cargo, gm.status_membro
                FROM grupos g
                JOIN grupo_membros gm ON gm.id_grupo = g.id_grupo
                JOIN sessoes s ON s.id_usuario = gm.id_usuario
                WHERE s.token = ? AND gm.status_membro = 'ativo'
                ORDER BY g.nome ASC`;
    
    const grupos = await consultar(conexao, sql, [sessao.token]);

    if(!grupos){
      return;
    }

    if(grupos.length === 0){
      console.log('Você ainda não foi adiconado a nenhum grupo');
      return;
    }

    console.log('=== LISTA DE GRUPOS ===');
    console.table(grupos);
}

async function alterarMensagem(conexao){
    if (!sessao?.token) {
        console.log('Faça login primeiro.');
        return;
    }

    const id_mensagem = (await ler('ID da mensagem: ')).trim();
    const nova_mensagem = (await ler ('Nova mensagem: ')).trim();

    if (!id_mensagem || !nova_mensagem) {
        console.log('Informe o ID da mensagem e o novo conteúdo.');
        return;
    }

    const ok = await chamar(conexao, 'call alterar_mensagem(?, ?, ?)', [sessao.token, nova_mensagem, id_mensagem]);

    if(ok){
        console.log('Mensagem alterada com sucesso');
    }
}

async function apagarMensagem(conexao){
    if (!sessao?.token) {
        console.log('Faça login primeiro.');
        return;
    }
    
    const id_mensagem = (await ler('Insira o ID da mensagem: ')).trim();

    if (!id_mensagem) {
        console.log('Informe o ID da mensagem.');
        return;
    }

    const ok = await chamar(conexao, 'call apagar_mensagem_remetente(?, ?)', [sessao.token, id_mensagem]);

    if(ok){
        console.log('Mensagem apagada com sucesso');
    }
}

async function amizade(conexao){
    if (!sessao?.token) {
        console.log('Faça login primeiro.');
        return;
    } 
    
    const usuario = (await ler('Insira o ID do usuário: ')).trim();

    if(!usuario){
        console.log('Você precisa informar o ID do usuário');
        return;
    }

    const ok = await chamar(conexao, 'call criar_aceitar_amizade(?, ?)', [sessao.token, usuario]);
    const usuarioB = usuario;

    if(ok){
        //consulta para saber como está o status na tabela para saber oq colcoar no console log
        const linha = await consultar(conexao,`
            SELECT a.status_amizade
            FROM amizades a
            INNER JOIN sessoes s ON s.token = ?
            WHERE (a.id_usuarioA = s.id_usuario AND a.id_usuarioB = ?)
                OR (a.id_usuarioA = ? AND a.id_usuarioB = s.id_usuario)
            LIMIT 1
            `,[sessao.token, usuarioB, usuarioB]);

        const status = linha?.[0]?.status_amizade;

        if(status){
            console.log('Amizade aceita com sucesso');
        }
        else{
            console.log('Solicitação de amizade enviado com sucesso');
        }
    }
}

async function desfazerAmizade(conexao){
    if (!sessao?.token) {
        console.log('Faça login primeiro.');
        return;
    } 

    const usuario = (await ler('Insira o ID do usuário: ')).trim();

    if(!usuario){
        console.log('Você precisa digitar o ID do usuário');
        return;
    }

    const ok = await chamar(conexao, 'call desfazer_amizade(?, ?)',[sessao.token, usuario]);

    if(ok){
        console.log('Amizade desfeita');
    }
}

async function verAmigos(conexao) {
  if (!sessao?.token) {
    console.log('Faça login primeiro.');
    return;
  }

  const sql = `SELECT u.id_usuario AS id_amigo, u.nome
              FROM amizades a
              JOIN sessoes s ON s.token = ? 
              JOIN usuarios u ON u.id_usuario = a.id_usuarioB
              WHERE a.id_usuarioA = s.id_usuario
                AND a.status_amizade = TRUE

              UNION

              SELECT u.id_usuario AS id_amigo, u.nome
              FROM amizades a
              JOIN sessoes s ON s.token = ? 
              JOIN usuarios u ON u.id_usuario = a.id_usuarioA
              WHERE a.id_usuarioB = s.id_usuario
                AND a.status_amizade = TRUE`;

  const amigos = await consultar(conexao, sql, [sessao.token, sessao.token]);

  if (!amigos) {
    return;
  }

  if (amigos.length === 0) {
    console.log('A sua lista de amigos está vazia.');
    return;
  }

  const formatado = amigos.map((linha) => ({
    ID: linha.id_amigo,
    Nome: linha.nome,
  }));

  console.log('=== AMIGOS ===');
  console.table(formatado);
}

async function ativacaoContasGestor(conexao){
  if (!sessao?.token) {
    console.log('Faça login primeiro.');
    return;
  } 

  const usuario = (await ler('Insira o ID do usuário: ')).trim();

  const sql = `SELECT ativo
              FROM usuarios 
              WHERE id_usuario = ?
              LIMIT 1`;
  
  const status = await consultar(conexao, sql, [Number(usuario)]);

  if(!status){
    return
  }

  if(status.length === 0){
      console.log('Conta não encontrada.');
    return;
  }

  const estavaAtiva = Boolean(status[0].ativo);

  const ok = await chamar(conexao, 'call ativacao_contas_gestor(?, ?)', [sessao.token, usuario]);

  if (ok) {
    if (estavaAtiva) {
      console.log('Usuário desativado com sucesso.');
    } else {
      console.log('Usuário ativado com sucesso.');
    }
  }
}

async function ativacaoGruposGestor(conexao){
  if (!sessao?.token) {
    console.log('Faça login primeiro.');
    return;
  } 

  const grupo = (await ler('Insira o ID do grupo: ')).trim();

  const sql = `SELECT ativo
              FROM grupos
              WHERE id_grupo = ?
              LIMIT 1`;
  
  const status = await consultar(conexao, sql, [Number(grupo)])

  if(!status){
    return
  }

  if(status.length === 0){
      console.log('Grupo não encontrado.');
    return;
  }

  const estavaAtivo = Boolean(status[0].ativo);

  const ok = await chamar(conexao, 'call ativacao_grupos_gestor(?, ?)', [sessao.token, grupo]);

  if (ok) {
    if (estavaAtivo) {
      console.log('Grupo desativado com sucesso.');
    } else {
      console.log('Grupo ativado com sucesso.');
    }
  }
}

async function chamarConsulta(conexao, sql, params = []){
  try {
    const [linhas] = await conexao.query(sql, params);
    return Array.isArray(linhas) && Array.isArray(linhas[0]) ? linhas[0] : linhas;
  } catch (err) {
    console.error('Erro na consulta:', err.sqlMessage || err.message);
    return null;
  }
}

async function consultarPercentualGestor(conexao){
  if (!sessao?.token) {
    console.log('Faça login primeiro.');
    return;
  }

  const dados = await chamarConsulta(conexao,'call consultar_percentual_gestor(?)',[sessao.token]);

  if (!dados) {
    return;
  }

  if (dados.length === 0) {
    console.log('\nNenhum dado encontrado para exibir.');
    return;
  }

  const formatado = dados.map((linha) => ({
    ID: linha.id_usuario,
    Nome: linha.nome,
    'Mensagens recebidas': linha.total_recebidas,
    'Percentual (%)': `${linha.percentual}%`,
  }));

  console.log('\n=== PERCENTUAL DE MENSAGENS RECEBIDAS (PRIVADO) ===');
  console.table(formatado);
}

async function consultarRankingAmigos(conexao){
  if (!sessao?.token) {
    console.log('Faça login primeiro.');
    return;
  }

  const dados = await chamarConsulta(conexao, 'call consultar_ranking_amigos(?)', [sessao.token]);

  if (!dados) {
    return;
  }

  if (dados.length === 0) {
    console.log('\nNenhum dado encontrado para exibir.');
    return;
  }

  const formatado = dados.map((linha) => ({
    ID: linha.id_usuario,
    Nome: linha.nome,
    'Quantidade de Amigos': linha.qtd_amigos,
  }));

  console.log('\n=== RANKING DE AMIGOS ===');
  console.table(formatado);
}

async function consultarQtdMembrosGrupo(conexao){
  if (!sessao?.token) {
    console.log('Faça login primeiro.');
    return;
  }

  const dados = await chamarConsulta(conexao, 'call consultar_qtd_membros(?)', [sessao.token]);

  if (!dados) {
    return;
  }

  if (dados.length === 0) {
    console.log('\nNenhum dado encontrado para exibir.');
    return;
  }

  const formatado = dados.map((linha) => ({
    ID: linha.id_grupo,
    Nome: linha.nome,
    Status: linha.ativo ? 'Ativo' : 'Inativo',    
    'Quantidade de Membros': linha.qtd_membros,
  }));

  console.log('\n=== QTD MEMBROS POR GRUPO ===');
  console.table(formatado);
}

async function consultarDenuncias(conexao){
  if (!sessao?.token) {
    console.log('Faça login primeiro.');
    return;
  }

  const dados = await chamarConsulta(conexao, 'call consultar_denuncias_gestor(?)', [sessao.token]);

  if (!dados) {
    return;
  }

  if (dados.length === 0) {
    console.log('\nNenhum dado encontrado para exibir.');
    return;
  }

  const formatado = dados.map((linha) => ({
    ID: linha.denunciado_id,
    Nome: linha.nome,
    Status: linha.conta_ativa ? 'Ativo' : 'Inativo',    
    'Quantidade de Denuncias': linha.qtd,
  }));

  console.log('\n=== QUANTIDADE DE DENUNCIAS POR USUÁRIO ( > 3 ) ===');
  console.table(formatado);
}

async function consultarMotivoDenuncias(conexao){
  if (!sessao?.token) {
    console.log('Faça login primeiro.');
    return;
  }

  const dados = await chamarConsulta(conexao, 'call consultar_motivos_denuncia_gestor(?)', [sessao.token]);

  if (!dados) {
    return;
  }

  if (dados.length === 0) {
    console.log('\nNenhum dado encontrado para exibir.');
    return;
  }

  const formatado = dados.map((linha) => ({
    'Motivo da Denúncia': linha.motivo,  
    'Quantidade de Denuncias': linha.total_denuncias,
  }));

  console.log('\n=== MOTIVOS DE DENUNCIAS ===');
  console.table(formatado);
}

async function consultarGruposUser(conexao){
  if (!sessao?.token) {
    console.log('Faça login primeiro.');
    return;
  }

  const dados = await chamarConsulta(conexao, 'call consultar_ranking_grupos(?)', [sessao.token]);

  if (!dados) {
    return;
  }

  if (dados.length === 0) {
    console.log('\nNenhum dado encontrado para exibir.');
    return;
  }

  const formatado = dados.map((linha) => ({
    ID: linha.id_usuario,
    Nome: linha.nome,  
    'Quantidade de Grupos': linha.qtd_grupos,
  }));

  console.log('\n=== QUANTIDADE DE GRUPOS POR USUÁRIO ===');
  console.table(formatado);
}

async function consultarUsersInativos(conexao){
  if (!sessao?.token) {
    console.log('Faça login primeiro.');
    return;
  }

  const dados = await chamarConsulta(conexao, 'call consultar_inativos_gestor(?)', [sessao.token]);

  if (!dados) {
    return;
  }

  if (dados.length === 0) {
    console.log('\nNenhum dado encontrado para exibir.');
    return;
  }

  const formatado = dados.map((linha) => ({
    ID: linha.id_usuario,
    Nome: linha.nome,  
    'Ultima Mensagem:': linha.ultima_mensagem,
    'Dias sem enviar Mensagem:': linha.dias_sem_enviar
  }));

  console.log('\n=== USERS INATIVOS ===');
  console.table(formatado);
}

async function consultarMensagemPeriodo(conexao){
  if (!sessao?.token) {
    console.log('Faça login primeiro.');
    return;
  }

  const usuario = (await ler('Indique o ID do usuário: ')).trim();
  const data_inicio = (await ler('Indique o período de início (AAAA-MM-DD): ')).trim();
  const data_fim = (await ler('Indique o período final (AAAA-MM-DD): ')).trim();

  const dados = await chamarConsulta(conexao, 'call mensagens_total_user(?, ?, ?, ?)', [sessao.token, Number(usuario), data_inicio, data_fim]);

  if (!dados) {
    return;
  }

  if (dados.length === 0) {
    console.log('\nNenhum dado encontrado para exibir.');
    return;
  }

  const formatado = dados.map((linha) => ({
    ID: linha.id_usuario,
    Nome: linha.nome,  
    'Mensagens Enviadas :': linha.enviadas,
    'Mensagens Recebidas:': linha.recebidas
  }));

  console.log(`\n=== MENSAGENS DO USUÁRIO ${usuario} pelo período de ${data_inicio} até ${data_fim} ===`);
  console.table(formatado);
}

async function main() {
  let conexao;

  try {
    conexao = await mysql.createConnection(CONFIG);
  } catch (err) {
    console.error('Erro de conexão:', err.message);
    rl.close();
    return;
  }

  let opcao = '';

  do {
    console.log('\n=== BEM VINDO AO TALKCHAT ===');

    if (!sessao?.token) {
      console.log(
        '[1] - Cadastrar usuário\n' +
        '[2] - Login\n' +
        '[0] - Sair'
      );

      opcao = (await ler('Opção: ')).trim();

      if (opcao === '1') await cadastrar(conexao);
      else if (opcao === '2') await fazerLogin(conexao);
      else if (opcao !== '0') console.log('Opção inválida.');
    } else {
      console.log(`(logado como ${sessao.tipo})`);

      if (sessao.tipo === 'gestor') {
        console.log(
          '[1] - Cadastrar Gestor\n' +
          '[2] - Ativar ou Desativar Contas\n' +
          '[3] - Ativar ou Desativar Grupos\n' +
          '[4] - Consultar Percentual de Mensagens Privadas\n' +
          '[5] - Consultar Ranking de Amigos\n' +
          '[6] - Consultar QTD Membros por Grupo\n' +
          '[7] - Consultar QTD de Denúncias\n' +
          '[8] - Consultar Motivo de Denúncias\n' +
          '[9] - Consultar QTD de Grupos por Usuário\n' +
          '[10] - Consultar Usuários Inativos\n' +
          '[11] - Consultar Mensagem de Usuário por Período\n' +
          '[12] - Logout\n' +
          '[0] - Sair'
        );

        opcao = (await ler('Opção: ')).trim();

        if (opcao === '1') await cadastrar(conexao);
        else if (opcao === '2') await ativacaoContasGestor(conexao);
        else if (opcao === '3') await ativacaoGruposGestor(conexao);
        else if (opcao === '4') await consultarPercentualGestor(conexao);
        else if (opcao === '5') await consultarRankingAmigos(conexao);
        else if (opcao === '6') await consultarQtdMembrosGrupo(conexao);
        else if (opcao === '7') await consultarDenuncias(conexao);
        else if (opcao === '8') await consultarMotivoDenuncias(conexao);
        else if (opcao === '9') await consultarGruposUser(conexao);
        else if (opcao === '10') await consultarUsersInativos(conexao);
        else if (opcao === '11') await consultarMensagemPeriodo(conexao);
        else if (opcao === '12') await fazerLogout(conexao);
        else if (opcao !== '0') console.log('Opção inválida.');
      } else {
        console.log(
          '[1] - Minhas informações\n' +
          '[2] - Alterar dados\n' +
          '[3] - Enviar mensagem privada\n' +
          '[4] - Ver caixa de mensagens\n' +
          '[5] - Grupos\n' +
          '[6] - Alterar Mensagens\n' +
          '[7] - Apagar Mensagens\n' +
          '[8] - Enviar ou Aceitar Amizade\n' +
          '[9] - Desfazer Amizade\n' +
          '[10] - Ver Lista de Amigos\n' +
          '[11] - Logout\n' +
          '[0] - Sair'
        );

        opcao = (await ler('Opção: ')).trim();

        if (opcao === '1') await verDadosUser(conexao);
        else if (opcao === '2') await alterarDadosProprios(conexao);
        else if (opcao === '3') await enviarMensagem(conexao);
        else if (opcao === '4') await verCaixaDeMensagens(conexao);
        else if (opcao === '5') {
          console.log('\n=== MENU DE GRUPOS ===');
          console.log(`(logado como ${sessao.tipo})`);
          console.log(
            '[1] - Criar grupo\n' +
            '[2] - Adicionar ou Expulsar Membros\n' +
            '[3] - Gerenciar cargo de membros\n' +
            '[4] - Gerenciar dados do grupo\n' +
            '[5] - Enviar Mensagem em Grupo\n' +
            '[6] - Enviar Mensagem Broadcast\n' +
            '[7] - Enviar Denúncia\n' +
            '[8] - Sair do Grupo\n' +
            '[9] - Ver membros do Grupo\n' +
            '[10] - Ver meus grupos\n' +
            '[0] - Voltar'
          );

          const opcaoG = (await ler('Opção: ')).trim();

          if (opcaoG === '1') await criarGrupo(conexao);
          else if (opcaoG === '2') await adicionarMembros(conexao);
          else if (opcaoG === '3') await gerenciarCargoMembros(conexao);
          else if (opcaoG === '4') await gerenciarDadosGrupo(conexao);
          else if (opcaoG === '5') await enviarMensagemGrupo(conexao);
          else if (opcaoG === '6') await mensagemBroadcast(conexao);
          else if (opcaoG === '7') await enviarDenuncia(conexao);
          else if (opcaoG === '8') await sairGrupo(conexao);
          else if (opcaoG === '9') await membrosGrupo(conexao);
          else if (opcaoG === '10') await gruposUsuario(conexao);
          else if (opcaoG !== '0') console.log('Opção inválida.');

        } else if (opcao === '6') await alterarMensagem(conexao);
        else if (opcao === '7') await apagarMensagem(conexao);
        else if (opcao === '8') await amizade(conexao);
        else if (opcao === '9') await desfazerAmizade(conexao);
        else if (opcao === '10') await verAmigos(conexao);
        else if (opcao === '11') await fazerLogout(conexao);
        else if (opcao !== '0') console.log('Opção inválida.');
      }
    }
  } while (opcao !== '0');

  if (sessao?.token) await fazerLogout(conexao);

  await conexao.end();
  rl.close();
}

main();
