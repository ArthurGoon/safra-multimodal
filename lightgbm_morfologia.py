"""LightGBM com variáveis morfológicas do mapa de vegetação (referência para a rede)."""
from safra_base import *
from scipy import ndimage as ndi
import lightgbm as lgb
from sklearn.model_selection import KFold
def morph(P):
    n=len(P); F={}
    for kb in (5,7,9):
        bth=ndi.grey_closing(P,size=(1,kb,kb))-P; wth=P-ndi.grey_opening(P,size=(1,kb,kb))
        F[f'bth{kb}']=bth.reshape(n,-1).mean(1); F[f'wth{kb}']=wth.reshape(n,-1).mean(1)
        for ko in (2,3):
            ob=ndi.grey_opening(bth,size=(1,ko,ko))
            F[f'bth{kb}_open{ko}']=ob.reshape(n,-1).mean(1)
            F[f'bth{kb}_open{ko}_gt30']=(ob>30).reshape(n,-1).mean(1)
            F[f'bth{kb}_open{ko}_gt50']=(ob>50).reshape(n,-1).mean(1)
            F[f'bth{kb}_line{ko}']=(bth-ob).reshape(n,-1).mean(1)
            F[f'wth{kb}_open{ko}']=ndi.grey_opening(wth,size=(1,ko,ko)).reshape(n,-1).mean(1)
    F['lap']=np.abs(4*P[:,1:-1,1:-1]-P[:,:-2,1:-1]-P[:,2:,1:-1]-P[:,1:-1,:-2]-P[:,1:-1,2:]).reshape(n,-1).mean(1)
    ob=ndi.grey_opening(ndi.grey_closing(P,size=(1,7,7))-P,size=(1,2,2))
    F['nblobs']=[ndi.label(ob[i]>40)[1] for i in range(n)]
    return pd.DataFrame(F)
def build(df):
    C,P=partes(df); X=features_gbm(df).reset_index(drop=True)
    X=pd.concat([X,morph(P)],axis=1)
    A,M=chuva_alinhada(C,df.semana_plantio.values)
    need=df.cultura.map({'milho':425,'soja':300,'trigo':200}).values
    S=A[:,2:12].sum(1); dry=1-df.irrigado.values
    X['S2_12']=S; X['wf']=np.where(dry==1,np.minimum(S,need)/need,1.0); X['excess']=dry*np.maximum(S-need,0)/need
    return X
if __name__=='__main__':
    tr,te=carregar(); y=tr.produtividade.values
    X=build(tr); Xt=build(te)
    o=np.zeros(len(y)); pt=np.zeros(len(te))
    for a,b in KFold(5,shuffle=True,random_state=0).split(X):
        m=lgb.LGBMRegressor(n_estimators=2000,learning_rate=0.03,num_leaves=31,subsample=0.8,subsample_freq=1,colsample_bytree=0.5,verbose=-1,n_jobs=4).fit(X.iloc[a],y[a])
        o[b]=m.predict(X.iloc[b]); pt+=m.predict(Xt)/5
    o=np.maximum(o,0.1); pt=np.maximum(pt,0.1)
    print('OOF rmse',np.sqrt(np.mean((o-y)**2)))
    for cu in ['milho','soja','trigo']:
        mm=(tr.cultura==cu).values; print(cu,np.sqrt(np.mean((o[mm]-y[mm])**2)))
    import os; os.makedirs('res_local',exist_ok=True); np.save('res_local/oof_lgbm_morf.npy',o); np.save('res_local/te_lgbm_morf.npy',pt)
