const readline = require('node:readline/promises');
const { stdin, stdout } = require('node:process');
const mysql = require('mysql2/promise');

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

async function enviarMensagem(conexao) {
  if (!sessao?.token) {
    console.log('Faça login primeiro.');
    return;
  }

  const destinoTxt = (await ler('ID do destinatário: ')).trim();
  if (Number(destinoTxt) <= 0) {
    console.log('ID inválido.');
    return;
  }

  const mensagem = await ler('Mensagem: ');

  const ok = await chamar(conexao, 'CALL enviar_mensagem_privada(?, ?, ?)',[sessao.token, Number(destinoTxt), mensagem]);
  if (ok) console.log('Mensagem enviada.');
}

async function verCaixaDeMensagens(conexao) {

  if (!sessao?.token) {
    console.log('Faça login primeiro.');
    return;
  }

  const sql = `
    SELECT
      m.id_mensagem,
      CASE
        WHEN m.id_grupo IS NOT NULL THEN CONCAT('Grupo #', m.id_grupo)
        ELSE CONCAT('Conversa #', m.id_conversa)
      END AS origem,
      u.nome AS remetente,
      m.conteudo,
      m.enviado_em,
      m.editado_em
    FROM mensagens m
    INNER JOIN sessoes s
      ON s.token = ?
    INNER JOIN usuarios u
      ON u.id_usuario = m.remetente_id
    LEFT JOIN conversas c
      ON c.id_conversa = m.id_conversa
    WHERE
      (
        m.id_conversa IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM conversa_participantes cp
          WHERE cp.id_conversa = m.id_conversa
            AND cp.id_usuario = s.id_usuario
        )
      )
      OR
      (
        m.id_grupo IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM grupo_membros gm
          WHERE gm.id_grupo = m.id_grupo
            AND gm.id_usuario = s.id_usuario
            AND gm.status_membro = 'ativo'
        )
      )
    ORDER BY m.enviado_em DESC
  `;

  const mensagens = await consultar(conexao, sql, [sessao.token]);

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

    const ok = await chamar(conexao, 'call criar_grupo(?, ?, @id)', [sessao.token, nome])
    if (ok) {
        const [linha] = await conexao.execute('SELECT @id as id_grupo');
        const id_grupo = linha[0]?.id_grupo;
        console.log ('Grupo criado com sucesso! ID do grupo: ${id_grupo}');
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

    const ok = await chamar(conexao, 'call gerenciar_cargo_grupo (?, ?, ?, ?)'[sessao.token, grupo, usuario, n_cargo]);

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

    if (!sessao.token) {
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
      console.log(
        '[1] - Alterar dados\n' +
        '[2] - Enviar mensagem privada\n' +
        '[3] - Ver caixa de mensagens\n' +
        '[4] - Grupos\n' +
        '[5] - Alterar Mensagens\n' +
        '[6] - Apagar Mensagens\n' +
        '[7] - Enviar ou Aceitar Amizade\n' +
        '[8] - Desfazer Amizade\n' +

        '[X] - Logout\n' +
        '[0] - Sair'
      );

      opcao = (await ler('Opção: ')).trim();

      if (opcao === '1') await alterarDadosProprios(conexao);
      else if (opcao === '2') await enviarMensagem(conexao);
      else if (opcao === '3') await verCaixaDeMensagens(conexao);

      else if (opcao === '4') {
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
        else if (opcaoG !== '0') console.log('Opção inválida.');
      } 

      else if(opcao === '5') await alterarMensagem(conexao);
      else if(opcao === '6') await apagarMensagem(conexao);
      else if(opcao === '7') await amizade(conexao);
      else if(opcao === '8') await desfazerAmizade(conexao);
      
      else if (opcao === 'X') {
        await fazerLogout(conexao);
      } else if (opcao !== '0') {
        console.log('Opção inválida.');
      }
    }
  } while (opcao !== '0');

  if (sessao.token) await fazerLogout(conexao);

  await conexao.end();
  rl.close();
}

main();
