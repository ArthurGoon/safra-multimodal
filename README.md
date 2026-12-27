# Previsão de safra com rede neural em PyTorch

[![CI](https://github.com/ArthurGoon/safra-multimodal/actions/workflows/ci.yml/badge.svg)](https://github.com/ArthurGoon/safra-multimodal/actions/workflows/ci.yml)

Dá para estimar quanto uma área de plantio vai produzir juntando os dados da lavoura, a chuva e um mapa de vegetação?

[![O pincel abre falhas na lavoura e a previsão cai de 6,4 para cerca de 6 toneladas por hectare; depois, uma seca de cinco semanas atravessa a estação e a irrigação protege a colheita](docs/painel.gif)](https://arthurgoon.github.io/safra-multimodal/)

### **[Abrir a lavoura e mexer na previsão](https://arthurgoon.github.io/safra-multimodal/)**

Pinte falhas na terra, arraste uma seca pelas semanas, mude o solo e o adubo. A cada gesto, a rede neural refaz a previsão no próprio navegador e mostra quanto cada informação pesou. O talhão da página é inventado; a rede é a deste repositório.

Saber a colheita antes ajuda a planejar transporte, armazenagem e compra de insumos. O difícil é que a informação chega em formatos diferentes: uma tabela, uma série de chuva semana a semana e uma imagem. Esta rede lê as três ao mesmo tempo.

## Resultado

- **A rede erra 0,38 t/ha** (toneladas por hectare), em 16 mil áreas de milho, soja e trigo que ela não tinha visto no treino. A produtividade média é de 3,2 t/ha.
- **É 20% menos que o melhor modelo de comparação**, um LightGBM (combinação de árvores de decisão) que erra 0,47. Prever sempre a média da cultura erra 1,09.
- **Ela acerta dentro de cada cultura.** Só saber se é milho, soja ou trigo já explica 66% da variação. Do que sobra, a rede explica 88%, e o LightGBM, 81%.

O erro é o RMSE, um erro típico que pesa mais os erros grandes.

| Cultura | Produtividade média (t/ha) | Erro da rede | Erro do LightGBM | Variação explicada pela rede |
|---|---:|---:|---:|---:|
| Milho | 5,2 | 0,53 | 0,64 | 88% |
| Soja | 1,9 | 0,27 | 0,37 | 90% |
| Trigo | 2,3 | 0,24 | 0,32 | 83% |

## O que os dados mostram

**A chuva conta a partir do plantio.** Pela semana do calendário, a relação com a produtividade é fraca, porque cada área é plantada em uma data. Contada a partir do plantio, ela aparece, mais forte entre cerca de 2 e 11 semanas depois. Sem esse alinhamento, o erro do LightGBM sobe de 0,48 para 0,53. Na página dá para ver o efeito: cinco semanas sem chuva tiram cerca de um terço da colheita prevista do milho típico quando vêm logo depois do plantio, e nada quando vêm no fim da estação.

![Relação entre a chuva de cada semana e a produtividade, pelo calendário e pelo plantio](figuras/chuva.png)

**Áreas com mais manchas de pouca vegetação produzem menos.** Na soja, as áreas sem manchas no mapa produzem em média 2,4 t/ha, e as que têm cinco ou mais, 1,3.

![Produtividade média conforme o número de manchas no mapa, por cultura](figuras/manchas.png)

**Linhas finas no mapa não atrapalham a produção.** O mapa também tem riscos de pouca vegetação com um pixel de largura, que confundem um modelo que só mede quanto do mapa está ralo. Com cultura, região, solo e adubo iguais, mais manchas acompanham uma produção menor, e mais linhas, não. Um filtro separa os dois casos: ele marca o que tem menos vegetação que o entorno e depois apaga o que é estreito demais. O exemplo abaixo é fictício.

![Mapa fictício com duas manchas e uma linha, antes e depois do filtro](figuras/mapa.png)

**Cada fonte acrescenta informação.** Erro do LightGBM, antes do ajuste, conforme recebe mais dados:

| Informação usada | Erro (t/ha) |
|---|---:|
| Só a cultura (média) | 1,09 |
| Dados da lavoura | 0,81 |
| Lavoura e chuva | 0,68 |
| Lavoura e mapa | 0,65 |
| Lavoura, chuva e mapa | 0,48 |

## Como foi feito

```text
tabela  -> camadas densas ----------------------------+
chuva   -> alinhada ao plantio -> GRU ----------------+-> camadas densas -> t/ha
mapa    -> original + 2 filtros -> CNN ---------------+
```

1. **Tabela.** Cultura, região, solo, área, adubo, semana do plantio e irrigação passam por camadas densas, as mais simples de uma rede.
2. **Chuva.** Uma GRU, rede que lê a série semana a semana e guarda memória, acumula a água desde o plantio.
3. **Mapa.** Uma CNN, rede própria para imagens, lê o mapa de 16 por 16 pixels e as duas versões filtradas. No treino, os mapas são girados, espelhados e recebem linhas finas desenhadas ao acaso, para a rede aprender a ignorá-las.
4. **Validação.** Os dados foram divididos em cinco partes. Cada uma foi prevista pela média de três redes treinadas só com as outras quatro.
5. **Comparação.** O LightGBM recebeu as mesmas informações já resumidas (somas de chuva depois do plantio, medidas das manchas). Para a comparação ser justa, 15 configurações dele foram testadas, e a melhor virou a referência.

| Modelo | Erro (t/ha) |
|---|---:|
| Média da cultura | 1,091 |
| LightGBM, sem as medidas das manchas | 0,550 |
| LightGBM, com as medidas das manchas | 0,483 |
| LightGBM ajustado, média de 3 modelos | 0,473 |
| Rede, com convoluções na chuva | 0,398 |
| Rede, sem os filtros do mapa | 0,380 |
| Rede completa, com GRU na chuva | 0,379 |

- **A GRU fez diferença.** Trocar as convoluções por ela na chuva reduziu o erro de 0,40 para 0,38, com intervalo de 95% de 0,017 a 0,022 t/ha para o ganho.
- **Os filtros do mapa ajudam o LightGBM, não a rede.** Eles levam o LightGBM de 0,55 para 0,48. Na rede, o ganho (0,380 para 0,379) é do tamanho da variação entre dois treinos da mesma rede (0,379 e 0,381): a CNN aprende a reconhecer manchas sozinha.
- **Combinar modelos não compensa.** Juntar quatro redes e o LightGBM dá 0,378.
- **O intervalo de 95% da vantagem sobre o LightGBM** vai de 19% a 21%.

## Limites

- **O erro vale para esta base.** Antes de usar em campo, a rede precisa ser validada com colheitas da região.
- **Não há ano nem fazenda na base.** Não dá para testar uma safra futura. O teste mais próximo foi prever regiões inteiras fora do treino: o erro do LightGBM foi de 0,48 para 0,52 t/ha.
- **A versão final foi escolhida nessa mesma validação**, entre cerca de 20 testadas, o que pode deixar o erro um pouco otimista. Refazendo a escolha entre as versões guardadas sem olhar a parte avaliada, o erro continua em 0,379.
- **São associações.** O adubo da página segue o padrão da base e não é recomendação de dose.
- **O erro varia com a cultura.** Em toneladas ele é maior no milho, que produz mais. Em proporção, é maior na soja.

## Como rodar

Os dados são de uma competição e não estão no repositório. Sem eles, dá para usar o painel, os testes e as figuras:

```bash
pip install -r requirements.txt pytest
python -m pytest testes               # usa áreas inventadas
python figuras.py                     # refaz as figuras a partir das médias em docs/resultados.json
python -m http.server -d docs         # painel em http://localhost:8000
```

Com `treino.csv` e `teste.csv` em `dados/safra/`:

```bash
python referencia_lightgbm.py --simples   # LightGBM sem as medidas das manchas
python referencia_lightgbm.py             # LightGBM com as medidas das manchas
python estudos.py                         # ajuste do LightGBM, fontes, calendário e regiões novas
python rede.py --sementes 3               # validação completa da rede (GPU recomendada)
python rede.py --sementes 3 --variante chuva_cnn
python rede.py --sementes 3 --variante mapa_simples
python rede.py --sementes 3 --primeira-semente 10 --nome completa_outras_sementes
python exportar_modelo.py                 # grava a rede para o navegador
python avaliar.py                         # compara tudo e grava docs/resultados.json
```

Sem GPU, `python rede.py --partes 1` treina uma das cinco partes em cerca de 40 minutos. É a rede usada na página.

| Arquivo | Conteúdo |
|---|---|
| `dados.py` | Leitura, alinhamento da chuva ao plantio e escalas |
| `rede.py` | Rede, filtros do mapa, treino e validação cruzada |
| `referencia_lightgbm.py`, `estudos.py` | Modelo de comparação e estudos |
| `avaliar.py`, `figuras.py` | Números e figuras deste texto |
| `exportar_modelo.py` | Grava os pesos da rede para o navegador |
| `docs/` | A página: `rede.js` e `calculo.js` (a rede), `terra.js` (o terreno), `estacao.js`, `rio.js` e `provas.js` (os gráficos) |
| `testes/` | Testes da rede, do painel e dos números deste texto |

<details>
<summary>Como a página faz as contas</summary>

- **A rede da página é uma só.** Ela treinou com 12.800 áreas e errou 0,38 t/ha em outras 3.200. O erro da comparação vem da média de três redes em cada parte.
- **O peso de cada fonte** é o valor de Shapley: a média de todas as ordens em que as três podem mudar, da área típica (solo 0,55, adubo de 160 kg/ha, plantio na 10ª semana, sem irrigação e com duas falhas) até a montada pelo visitante. As três partes somam exatamente a diferença.
- **A época da seca pesa mais que a quantidade de chuva.** Na área típica de milho, tirar os mesmos 60 mm custa até 1,0 t/ha na pior semana e nada da 26ª em diante.
- **A área típica rende mais que a maioria.** Ela tem valores do meio da base e nenhum problema grave: cerca de três em cada quatro áreas da mesma cultura colhem menos.

</details>

**Ferramentas:** Python (PyTorch, LightGBM, pandas, SciPy, scikit-learn) e JavaScript no painel.

<details>
<summary>English summary</summary>

A PyTorch network that estimates crop yield (tonnes per hectare) for 16,000 corn, soybean and wheat plots from three kinds of data: a table, a weekly rainfall series and a 16x16 vegetation map.

- In 5-fold cross-validation it reaches an RMSE of 0.38 t/ha, 20% lower than the best LightGBM. Predicting the crop average gives 1.09.
- Crop type alone explains 66% of the variation. The network explains 88% of what is left.
- Rainfall matters when counted from planting, mostly from week 2 to week 11. More compact bare patches on the map go with lower yield, more thin lines do not.
- Replacing 1D convolutions with a GRU on the rainfall series lowered the error from 0.40 to 0.38. Hand-made patch filters helped LightGBM but not the network, which learns them by itself.

The error holds for this dataset; validate it on local harvests before using it in the field. On the [interactive page](https://arthurgoon.github.io/safra-multimodal/) (in Portuguese) you paint bare patches on a fictional plot, drag a drought across the season and watch the network, running in the browser, redo the forecast.

</details>
