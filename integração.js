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
  if (!sessao.token) {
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
  if (!sessao.token) {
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

  // Ajuste as colunas de `conversas` conforme a estrutura da sua tabela `conversas`
  // (ex.: usuario1_id / usuario2_id, ou participacao em tabela auxiliar).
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
      (m.id_conversa IS NOT NULL AND (c.usuario1_id = s.id_usuario OR c.usuario2_id = s.id_usuario))
      OR
      (m.id_grupo IS NOT NULL AND EXISTS (
        SELECT 1
        FROM membros_grupo mg
        WHERE mg.id_grupo = m.id_grupo
          AND mg.id_usuario = s.id_usuario
      ))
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
        '[3] - Ver caixa de mensagem\n' 
      );

      opcao = (await ler('Opção: ')).trim();

      if (opcao === '1') await alterarDadosProprios(conexao);
      else if (opcao === '2') await enviarMensagem(conexao);
      else if (opcao === '3') await verCaixaDeMensagens(conexao);
      
    }
  } while (opcao !== '0');

  if (sessao.token) await fazerLogout(conexao);

  await conexao.end();
  rl.close();
}

main();
