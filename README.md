# Previsão de safra com redes neurais

[![CI](https://github.com/ArthurGoon/safra-multimodal/actions/workflows/ci.yml/badge.svg)](https://github.com/ArthurGoon/safra-multimodal/actions/workflows/ci.yml)

Rede neural multimodal em PyTorch que estima a produtividade (toneladas por hectare) de 16 mil talhões (áreas de plantio) de milho, soja e trigo a partir de três tipos de dado: uma tabela, a série semanal de chuva e um mapa de vegetação.

![Erro de cada modelo](docs/comparacao.png)

**Resultado principal.** A rede erra 0,38 t/ha, 21% menos que o melhor LightGBM (0,48) e 65% menos que chutar a média da cultura (1,09). Ela explica 96% da variação da produtividade em validação cruzada.

## O que fez diferença

**1. Alinhar a chuva ao plantio.** Pela semana do calendário, a chuva quase não se relaciona com a colheita. Contada a partir da semana de plantio, o efeito aparece, concentrado mais ou menos entre a 2ª e a 11ª semana.

![Chuva pela semana do calendário e pela semana depois do plantio](docs/chuva.png)

**2. Ensinar a rede a ver manchas, não linhas.** O que derruba a produção são manchas compactas no mapa de vegetação. Linhas finas são ruído. Um filtro morfológico (top-hat) entra como canal extra da CNN e separa os dois casos.

![Mapa original, manchas e linhas, e só manchas](docs/mapa.png)

**3. Usar uma rede com memória na chuva.** O efeito da água é acumulado. Trocar a CNN de uma dimensão por uma GRU levou o erro de 0,40 para 0,38.

## Arquitetura

```text
tabela  -> MLP + embeddings de cultura e região ------+
chuva   -> alinhada ao plantio + máscara -> GRU ------+-> concatenação -> MLP -> t/ha
mapa    -> 3 canais (original e top-hats) -> CNN -----+
```

- Aumento de dados no mapa com rotações, espelhos e linhas falsas, para a rede aprender a ignorá-las.
- AdamW com OneCycle, média de sementes e de 5 partes da validação cruzada.
- Combinação final de redes com pesos não negativos (NNLS).

## Experimentos

| Modelo | RMSE (t/ha) |
|---|---:|
| Média da cultura | 1,091 |
| LightGBM, variáveis simples | 0,548 |
| LightGBM, com morfologia do mapa | 0,481 |
| Rede, CNN na chuva + morfologia + aumento de dados | 0,398 |
| Rede, GRU de 2 camadas | 0,380 |
| **Rede, GRU de 2 camadas + morfologia + aumento de dados** | **0,379** |
| Combinação de 5 redes + LightGBM | 0,378 |

Validação cruzada de 5 partes nos 16 mil talhões de treino. Atenção (transformer) na chuva e BatchEnsemble foram testados e não melhoraram o resultado.

## Rodar

Os dados são da disciplina de Laboratório de Estatística Aplicada (UFSCar, 2026) e não estão no repositório. Com `treino.csv` e `teste.csv` em `dados/safra/`:

```bash
pip install -r requirements.txt
python referencia_lightgbm.py --simples   # LightGBM com variáveis simples
python referencia_lightgbm.py             # LightGBM com morfologia
python rede.py --partes 1                 # 1 das 5 partes da rede (cerca de 40 min em CPU)
python rede.py --sementes 3               # validação cruzada completa (GPU recomendada)
python combinar.py                        # combina a rede com o LightGBM
```

Os testes usam dados sintéticos e rodam sem a base:

```bash
pip install pytest
python -m pytest testes
```

| Arquivo | Conteúdo |
|---|---|
| `dados.py` | Leitura, alinhamento da chuva ao plantio e canais morfológicos do mapa |
| `rede.py` | Arquitetura, aumento de dados, treino e validação cruzada |
| `referencia_lightgbm.py` | Referência com LightGBM, simples e com morfologia |
| `combinar.py` | Combinação dos modelos com pesos não negativos |
| `testes/` | Testes do alinhamento, da morfologia e da rede |

<details>
<summary>English summary</summary>

Multimodal PyTorch network that predicts crop yield for 16,000 plots from tabular data, weekly rainfall and a vegetation map. It reaches an RMSE of 0.38 t/ha in 5-fold cross-validation, 21% lower than the best LightGBM, and explains 96% of the variation. Three ideas made the difference: aligning rainfall to the planting week, feeding the CNN morphological channels that separate compact damage from thin lines, and using a GRU to accumulate water over time.

</details>
